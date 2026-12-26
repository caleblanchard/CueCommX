import { join } from "node:path";

import type { WebSocket } from "ws";

import type { CoreCueCommXConfig } from "../../src/config.js";

export interface CollectedMessage {
  payload?: unknown;
  type: string;
}

export function buildTestConfig(
  workingDirectory: string,
  overrides: Partial<CoreCueCommXConfig> = {},
): CoreCueCommXConfig {
  return {
    announcedIp: undefined,
    dataDir: workingDirectory,
    dbFile: "cuecommx.db",
    dbPath: join(workingDirectory, "cuecommx.db"),
    host: "127.0.0.1",
    httpsPort: 3443,
    logLevel: "info",
    maxChannels: 16,
    maxUsers: 30,
    port: 0,
    rtcMaxPort: 41000,
    rtcMinPort: 40000,
    serverName: "Main Church",
    ...overrides,
  };
}

export function toWebSocketUrl(address: string): string {
  return address.replace("http://", "ws://").replace(/\/$/, "");
}

export function createJsonMessageCollector(socket: WebSocket, defaultTimeoutMs: number = 5_000) {
  const queuedMessages: CollectedMessage[] = [];
  const waiters: Array<{
    reject: (error: Error) => void;
    resolve: (message: CollectedMessage) => void;
    timer: ReturnType<typeof setTimeout>;
    type: string;
  }> = [];

  const handleMessage = (payload: Buffer): void => {
    const parsed = JSON.parse(payload.toString()) as CollectedMessage;
    const waiterIndex = waiters.findIndex((waiter) => waiter.type === parsed.type);

    if (waiterIndex !== -1) {
      const [waiter] = waiters.splice(waiterIndex, 1);

      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.resolve(parsed);
      }

      return;
    }

    queuedMessages.push(parsed);
  };

  socket.on("message", handleMessage);

  return {
    async next<T>(type: string, timeoutMs: number = defaultTimeoutMs): Promise<T> {
      const existingIndex = queuedMessages.findIndex((message) => message.type === type);

      if (existingIndex !== -1) {
        const [message] = queuedMessages.splice(existingIndex, 1);

        if (!message) {
          throw new Error(`Queued websocket message "${type}" was missing.`);
        }

        return message as T;
      }

      return await new Promise<T>((resolve, reject) => {
        const waiter = {
          reject,
          resolve: (message: CollectedMessage) => resolve(message as T),
          timer: setTimeout(() => {
            const index = waiters.indexOf(waiter);

            if (index !== -1) {
              waiters.splice(index, 1);
            }

            reject(new Error(`Timed out waiting for websocket message "${type}".`));
          }, timeoutMs),
          type,
        };

        waiters.push(waiter);
      });
    },
    stop(): void {
      socket.off("message", handleMessage);

      for (const waiter of waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error("Stopped waiting for websocket messages."));
      }
    },
  };
}

interface BufferedMessage {
  payload?: unknown;
  type: string;
}

interface BufferedMessageQueue {
  messages: BufferedMessage[];
  waiters: Array<{
    reject: (error: Error) => void;
    resolve: (message: BufferedMessage) => void;
    timer: ReturnType<typeof setTimeout>;
    type: string;
  }>;
}

const bufferedMessageQueues = new WeakMap<WebSocket, BufferedMessageQueue>();

function errorMessage(message: BufferedMessage, waitingFor: string): Error {
  return new Error(`Received signal:error while waiting for "${waitingFor}": ${JSON.stringify(message.payload)}`);
}

/**
 * Buffers every message on a socket so frames arriving together or between waits
 * are never dropped while a waiter is being replaced.
 */
export function attachMessageBuffer(socket: WebSocket): BufferedMessageQueue {
  const existing = bufferedMessageQueues.get(socket);
  if (existing) {
    return existing;
  }

  const queue: BufferedMessageQueue = { messages: [], waiters: [] };
  bufferedMessageQueues.set(socket, queue);

  socket.on("message", (data: Buffer | string) => {
    const parsed = JSON.parse(data.toString()) as BufferedMessage;
    const waiterIndex = queue.waiters.findIndex((waiter) => waiter.type === parsed.type);

    if (waiterIndex !== -1) {
      const [waiter] = queue.waiters.splice(waiterIndex, 1);

      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.resolve(parsed);
      }

      return;
    }

    if (parsed.type === "signal:error" && queue.waiters.length > 0) {
      const [waiter] = queue.waiters.splice(0, 1);

      if (waiter) {
        clearTimeout(waiter.timer);
        waiter.reject(errorMessage(parsed, waiter.type));
      }

      return;
    }

    queue.messages.push(parsed);
  });

  return queue;
}

export async function waitForJsonMessage<T>(
  socket: WebSocket,
  type: string,
  timeoutMs: number = 15_000,
): Promise<T> {
  const queue = attachMessageBuffer(socket);
  const matchingIndex = queue.messages.findIndex((message) => message.type === type);

  if (matchingIndex !== -1) {
    const [message] = queue.messages.splice(matchingIndex, 1);

    if (!message) {
      throw new Error(`Queued websocket message "${type}" was missing.`);
    }

    return message as T;
  }

  const nextError = queue.messages[0];
  if (nextError?.type === "signal:error") {
    throw errorMessage(nextError, type);
  }

  return await new Promise<T>((resolve, reject) => {
    const waiter = {
      reject,
      resolve: (message: BufferedMessage) => resolve(message as T),
      timer: setTimeout(() => {
        const index = queue.waiters.indexOf(waiter);

        if (index !== -1) {
          queue.waiters.splice(index, 1);
        }

        reject(new Error(`Timed out waiting for websocket message "${type}".`));
      }, timeoutMs),
      type,
    };

    queue.waiters.push(waiter);
  });
}

export async function withTimeout<T>(
  operation: Promise<T>,
  label: string,
  timeoutMs: number = 2_000,
): Promise<T> {
  return await new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out during ${label}.`));
    }, timeoutMs);

    operation.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
