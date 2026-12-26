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

export async function waitForJsonMessage<T>(
  socket: WebSocket,
  type: string,
  timeoutMs: number = 15_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;

  while (true) {
    const remainingMs = deadline - Date.now();

    if (remainingMs <= 0) {
      throw new Error(`Timed out waiting for websocket message "${type}".`);
    }

    const payload = await new Promise<Buffer>((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.off("message", handleMessage);
        reject(new Error(`Timed out waiting for websocket message "${type}".`));
      }, remainingMs);

      function handleMessage(data: Buffer): void {
        clearTimeout(timer);
        socket.off("message", handleMessage);
        resolve(data);
      }

      socket.on("message", handleMessage);
    });
    const parsed = JSON.parse(payload.toString()) as { payload?: unknown; type: string };

    if (parsed.type === type) {
      return parsed as T;
    }

    if (parsed.type === "signal:error") {
      throw new Error(`Received signal:error while waiting for "${type}": ${JSON.stringify(parsed.payload)}`);
    }
  }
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
