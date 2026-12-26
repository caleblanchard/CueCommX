import type { UserRole } from "@cuecommx/protocol";
import { WebSocket } from "ws";
import { describe, expect, it, vi, type Mock } from "vitest";

import type { DatabaseService } from "../src/db/database.js";
import type { OscService } from "../src/osc/service.js";
import type { RecordingService } from "../src/recording/service.js";
import { ConnectionRegistry } from "../src/realtime/connections.js";
import { CloseCodes } from "../src/realtime/close-codes.js";
import {
  OperatorSessionOutcomeDispatcher,
  type OutcomeCoordination,
  type OutcomeMediaRouting,
} from "../src/realtime/outcome-dispatcher.js";
import type {
  OperatorSessionCoordinationResult,
  OperatorSessionCoordinationStep,
  OperatorSessionProjectionSnapshot,
  OperatorSessionSummary,
} from "../src/realtime/types.js";

interface FakeSocket {
  close: Mock;
  readyState: number;
  send: Mock;
  socket: WebSocket;
}

function createSocket(readyState: number = WebSocket.OPEN): FakeSocket {
  const close = vi.fn();
  const send = vi.fn();
  const socket = { close, readyState, send } as unknown as WebSocket;
  return { close, readyState, send, socket };
}

function fakeService<T>(methods: Record<string, unknown>): T {
  return methods as unknown as T;
}

function accept(steps: OperatorSessionCoordinationStep[]): OperatorSessionCoordinationResult {
  return { decision: "accepted", steps };
}

function emptyProjection(): OperatorSessionProjectionSnapshot {
  return { allPage: null, directCalls: [], sessions: [] };
}

interface HarnessOverrides {
  coordination?: Partial<OutcomeCoordination>;
  database?: Partial<DatabaseService>;
  mediaRouting?: { applyCoordinationStep?: Mock<OutcomeMediaRouting["applyCoordinationStep"]> };
  onStateChange?: () => void;
  oscService?: Partial<OscService>;
  recordingService?: Partial<RecordingService>;
}

function createHarness(overrides: HarnessOverrides = {}) {
  const connections = new ConnectionRegistry(60_000);
  const database = fakeService<DatabaseService>({
    listChannels: vi.fn(() => []),
    listGroups: vi.fn(() => []),
    listUsers: vi.fn(() => []),
    logEvent: vi.fn(),
    ...overrides.database,
  });
  const oscService = fakeService<OscService>({
    notifyAllPageStart: vi.fn(),
    ...overrides.oscService,
  });
  const recordingService = fakeService<RecordingService>({
    logTalkEvent: vi.fn(),
    ...overrides.recordingService,
  });
  const coordination = {
    lifecycle: vi.fn(() => accept([])),
    readMediaRoutingContext: vi.fn(() => undefined),
    readProjectionSnapshot: vi.fn(emptyProjection),
    readSessionSummary: vi.fn((): OperatorSessionSummary => ({
      channelIds: [],
      role: "operator",
      sessionToken: "",
      userId: "",
      username: "",
    })),
    ...overrides.coordination,
  } satisfies OutcomeCoordination;
  const mediaRouting = {
    applyCoordinationStep: vi.fn<OutcomeMediaRouting["applyCoordinationStep"]>(async () => accept([])),
    ...overrides.mediaRouting,
  } satisfies OutcomeMediaRouting;
  const dispatcher = new OperatorSessionOutcomeDispatcher({
    connections,
    coordination,
    database,
    mediaRouting,
    onStateChange: overrides.onStateChange,
    oscService,
    recordingService,
  });

  return {
    connections,
    coordination,
    database,
    dispatcher,
    mediaRouting,
    oscService,
    recordingService,
  };
}

describe("OperatorSessionOutcomeDispatcher", () => {
  it("serializes applied outcomes and routes transport steps through ConnectionRegistry", async () => {
    const { connections, dispatcher } = createHarness();
    const first = createSocket();
    const second = createSocket();
    const closed = createSocket(WebSocket.CLOSED);
    const firstConnection = connections.add(first.socket);
    firstConnection.sessionToken = "sess-1";
    connections.add(closed.socket).sessionToken = "sess-1";
    const secondConnection = connections.add(second.socket);
    secondConnection.sessionToken = "sess-2";

    const order: string[] = [];
    await Promise.all([
      dispatcher.apply(() => {
        order.push("first");
        return accept([{ adapter: "transport", kind: "send", message: { type: "tally:update", payload: { sources: [] } }, sessionToken: "sess-1" }]);
      }),
      dispatcher.apply(() => {
        order.push("second");
        return accept([{ adapter: "transport", kind: "disconnect", detachReason: "revoked", code: 4403, reason: "revoked", sessionToken: "sess-2" }]);
      }),
    ]);

    expect(order).toEqual(["first", "second"]);
    expect(first.send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(first.send.mock.calls[0][0])).toEqual({ type: "tally:update", payload: { sources: [] } });
    expect(second.close).toHaveBeenCalledWith(4403, "revoked");
    expect(connections.get(second.socket)?.detachReason).toBe("revoked");
    expect(closed.send).not.toHaveBeenCalled();
  });

  it("uses the token-scoped delivery fallback only for the matching session", async () => {
    const { dispatcher } = createHarness();
    const socket = createSocket();
    const fallback = { sessionToken: "sess-new", socket: socket.socket };

    await dispatcher.apply(
      () => accept([
        { adapter: "transport", kind: "send", message: { type: "tally:update", payload: { sources: [] } }, sessionToken: "sess-new" },
        { adapter: "transport", kind: "send", message: { type: "tally:update", payload: { sources: [] } }, sessionToken: "sess-other" },
      ]),
      fallback,
    );

    expect(socket.send).toHaveBeenCalledTimes(1);
  });

  it("applies audit, OSC, recording, and projection steps through one error boundary", async () => {
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { database, dispatcher, oscService, recordingService } = createHarness({
        database: { logEvent: vi.fn(() => { throw new Error("db down"); }) },
        onStateChange: vi.fn(() => { throw new Error("hooks down"); }),
        oscService: { notifyAllPageStart: vi.fn() },
        recordingService: { logTalkEvent: vi.fn(() => { throw new Error("recorder down"); }) },
      });

      await expect(dispatcher.apply(() => accept([
        { adapter: "audit", eventType: "talk.start", userId: "u1", username: "Alice" },
        { adapter: "osc", kind: "all-page-start", username: "Alice" },
        { adapter: "recording", channelIds: ["ch-1"], mode: "start", userId: "u1", username: "Alice" },
        { adapter: "projection", projection: "public-state" },
      ]))).resolves.toBeUndefined();

      expect(database.logEvent).toHaveBeenCalledWith({
        channel_id: undefined,
        details: undefined,
        event_type: "talk.start",
        user_id: "u1",
        username: "Alice",
      });
      expect(oscService.notifyAllPageStart).toHaveBeenCalledWith("Alice");
      expect(recordingService.logTalkEvent).toHaveBeenCalledWith("start", "u1", "Alice", ["ch-1"]);
      expect(errorLog).toHaveBeenCalledTimes(3);
    } finally {
      errorLog.mockRestore();
    }
  });

  it("broadcasts the admin dashboard only to admin and operator roles", async () => {
    const roles = new Map<string, UserRole>([["admin-sess", "admin"], ["user-sess", "user"]]);
    const { connections, dispatcher } = createHarness({
      coordination: {
        readSessionSummary: vi.fn((sessionToken: string): OperatorSessionSummary | undefined => {
          const role = roles.get(sessionToken);
          return role
            ? { channelIds: [], role, sessionToken, userId: "", username: "" }
            : undefined;
        }),
      },
    });
    const admin = createSocket();
    const viewer = createSocket();
    connections.add(admin.socket).sessionToken = "admin-sess";
    connections.add(viewer.socket).sessionToken = "user-sess";

    await dispatcher.apply(() => accept([{ adapter: "projection", projection: "admin-dashboard" }]));

    expect(admin.send).toHaveBeenCalledTimes(1);
    expect(viewer.send).not.toHaveBeenCalled();
  });

  it("replaces and cancels timers, and applies timer lifecycles through coordination", async () => {
    const { coordination, dispatcher } = createHarness();

    await dispatcher.apply(() => accept([
      { adapter: "timer", delayMs: 20, key: "call-1", kind: "schedule", timerType: "direct-call-timeout" },
      { adapter: "timer", delayMs: 20, key: "signal-1", kind: "schedule", timerType: "signal-expire" },
    ]));

    await dispatcher.apply(() => accept([
      { adapter: "timer", key: "signal-1", kind: "cancel", timerType: "signal-expire" },
    ]));

    await vi.waitFor(() => expect(coordination.lifecycle).toHaveBeenCalledTimes(1));
    expect(coordination.lifecycle).toHaveBeenCalledWith({
      at: expect.any(Number),
      change: { callId: "call-1", type: "direct-call.timeout" },
    });

    await dispatcher.apply(() => accept([
      { adapter: "timer", delayMs: 30, key: "call-2", kind: "schedule", timerType: "direct-call-timeout" },
    ]));
    dispatcher.clearTimers();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(coordination.lifecycle).toHaveBeenCalledTimes(1);
  });

  it("applies media error and disconnect steps in order for every affected session", async () => {
    const disconnectReason = "x".repeat(200).slice(0, 123);
    const { connections, dispatcher } = createHarness({
      mediaRouting: {
        applyCoordinationStep: vi.fn<OutcomeMediaRouting["applyCoordinationStep"]>(async (step) => {
          const steps: OperatorSessionCoordinationStep[] = [
            {
              adapter: "transport",
              kind: "send",
              sessionToken: step.sessionToken,
              message: { type: "signal:error", payload: { code: "media-error", message: "x".repeat(200) } },
            },
            {
              adapter: "transport",
              kind: "disconnect",
              sessionToken: step.sessionToken,
              code: CloseCodes.mediaFailure,
              reason: disconnectReason,
            },
          ];
          return {
            decision: "rejected",
            rejection: { code: "media-error", message: "x".repeat(200) },
            steps,
          } satisfies OperatorSessionCoordinationResult;
        }),
      },
    });
    const first = createSocket();
    const second = createSocket();
    connections.add(first.socket).sessionToken = "sess-1";
    connections.add(second.socket).sessionToken = "sess-2";

    await dispatcher.apply(() => accept([
      { adapter: "media-routing", kind: "reconcile", reason: "refresh", sessionToken: "sess-1" },
      { adapter: "media-routing", kind: "reconcile", reason: "refresh", sessionToken: "sess-2" },
    ]));

    expect(first.send).toHaveBeenCalledTimes(1);
    expect(JSON.parse(first.send.mock.calls[0][0]).payload.code).toBe("media-error");
    expect(first.close).toHaveBeenCalledWith(CloseCodes.mediaFailure, disconnectReason);
    expect(second.close).toHaveBeenCalledWith(CloseCodes.mediaFailure, disconnectReason);
  });

  it("propagates factory errors without poisoning the outcome queue", async () => {
    const { dispatcher } = createHarness();
    const order: string[] = [];

    await Promise.all([
      dispatcher.apply(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        order.push("async");
        return accept([]);
      }),
      dispatcher.apply(() => {
        order.push("sync");
        return accept([]);
      }),
      expect(dispatcher.apply(async () => {
        throw new Error("coordination failed");
      })).rejects.toThrow("coordination failed"),
      dispatcher.apply(() => {
        order.push("after-failure");
        return accept([]);
      }),
    ]);

    expect(order).toEqual(["async", "sync", "after-failure"]);
    expect(await dispatcher.drain()).toBeUndefined();
  });

  it("truncates multibyte disconnect reasons to at most 123 UTF-8 bytes at the transport seam", async () => {
    const { connections, dispatcher } = createHarness();
    const socket = createSocket();
    connections.add(socket.socket).sessionToken = "sess-1";

    await dispatcher.apply(() => accept([{
      adapter: "transport",
      kind: "disconnect",
      sessionToken: "sess-1",
      code: CloseCodes.mediaFailure,
      reason: "a".repeat(122) + "€".repeat(10),
    }]));

    expect(socket.close).toHaveBeenCalledWith(CloseCodes.mediaFailure, "a".repeat(122));
    expect(Buffer.byteLength(socket.close.mock.calls[0][1], "utf8")).toBeLessThanOrEqual(123);
  });

  it("closes media failures without revoking state or using an unrelated delivery fallback", async () => {
    const { connections, dispatcher } = createHarness({
      mediaRouting: {
        applyCoordinationStep: vi.fn<OutcomeMediaRouting["applyCoordinationStep"]>(async () => ({
          decision: "rejected",
          rejection: { code: "media-error", message: "media down" },
          steps: [{
            adapter: "transport",
            kind: "disconnect",
            sessionToken: "sess-media",
            code: CloseCodes.mediaFailure,
            reason: "media down",
          }],
        })),
      },
    });
    const failed = createSocket();
    const fallback = createSocket();
    connections.add(failed.socket).sessionToken = "sess-media";

    await dispatcher.apply(
      () => accept([{ adapter: "media-routing", kind: "reconcile", reason: "talk", sessionToken: "sess-media" }]),
      { sessionToken: "sess-auth", socket: fallback.socket },
    );

    expect(failed.close).toHaveBeenCalledWith(CloseCodes.mediaFailure, "media down");
    expect(connections.get(failed.socket)?.detachReason).toBeUndefined();
    expect(fallback.close).not.toHaveBeenCalled();
  });

  it("applies media outcomes on the same serialized queue and drains it", async () => {
    const { connections, dispatcher, mediaRouting } = createHarness();
    mediaRouting.applyCoordinationStep.mockResolvedValue(accept([
      { adapter: "transport", kind: "send", message: { type: "tally:update", payload: { sources: [] } }, sessionToken: "sess-1" },
    ]));
    const socket = createSocket();
    connections.add(socket.socket).sessionToken = "sess-1";

    await dispatcher.apply(
      () => accept([{ adapter: "media-routing", kind: "register", sessionToken: "sess-1" }]),
    );

    expect(mediaRouting.applyCoordinationStep).toHaveBeenCalledTimes(1);
    expect(socket.send).toHaveBeenCalledTimes(1);
    await expect(dispatcher.drain()).resolves.toBeUndefined();
  });
});
