import { EventEmitter } from "node:events";

import { describe, expect, it } from "vitest";
import type { WebSocket } from "ws";

import { attachMessageBuffer, waitForJsonMessage } from "./realtime.js";

function fakeSocket(): WebSocket {
  const socket = new EventEmitter() as WebSocket;
  attachMessageBuffer(socket);
  return socket;
}

function emitMessage(socket: WebSocket, message: { payload?: unknown; type: string }): void {
  socket.emit("message", Buffer.from(JSON.stringify(message)));
}

describe("waitForJsonMessage", () => {
  it("buffers messages that arrive before a waiter is registered", async () => {
    const socket = fakeSocket();
    emitMessage(socket, { type: "session:ready" });
    emitMessage(socket, { type: "presence:update" });
    emitMessage(socket, { payload: { requestId: "req-send" }, type: "media:transport:created" });

    await expect(waitForJsonMessage(socket, "session:ready")).resolves.toMatchObject({ type: "session:ready" });
    await expect(waitForJsonMessage(socket, "media:transport:created")).resolves.toMatchObject({
      payload: { requestId: "req-send" },
    });
  });

  it("does not drop frames emitted in the same batch when one waiter resolves", async () => {
    const socket = fakeSocket();
    const ready = waitForJsonMessage(socket, "session:ready");

    emitMessage(socket, { type: "session:ready" });
    emitMessage(socket, { type: "presence:update" });
    emitMessage(socket, { payload: { requestId: "req-recv" }, type: "media:transport:created" });

    await expect(ready).resolves.toMatchObject({ type: "session:ready" });
    await expect(waitForJsonMessage(socket, "media:transport:created")).resolves.toMatchObject({
      payload: { requestId: "req-recv" },
    });
  });

  it("fails fast with the server error payload on signal:error", async () => {
    const socket = fakeSocket();
    emitMessage(socket, { payload: { code: "media-error", message: "port bind failed" }, type: "signal:error" });

    await expect(waitForJsonMessage(socket, "media:transport:created")).rejects.toThrow(
      /Received signal:error.*port bind failed/,
    );
  });
});
