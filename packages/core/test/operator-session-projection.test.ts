import { parseServerSignalingMessage, type ChannelInfo, type ChatMessagePayload } from "@cuecommx/protocol";
import { describe, expect, it } from "vitest";

import {
  createOperatorChatUIState,
  createOperatorProjectionState,
  operatorClientReducer,
  reduceOperatorSessionProjection,
  resetOperatorSessionProjection,
  type OperatorClientStore,
  type OperatorProjectionState,
  type OperatorSessionClientState,
} from "../src/index.js";

const channel: ChannelInfo = {
  id: "chan-1",
  name: "Program",
  color: "#ff0000",
  isGlobal: false,
  channelType: "program",
  priority: 5,
};

const user = { id: "user-1", username: "Dana", role: "operator" as const, channelPermissions: [] };

const chat: ChatMessagePayload = {
  id: "msg-1",
  channelId: "chan-1",
  userId: "user-2",
  username: "Alex",
  text: "Standby",
  timestamp: 1000,
  messageType: "text",
};

type TestClientState = OperatorSessionClientState & {
  readonly loading: boolean;
  readonly operatorSessionError?: string;
};

const baseState: TestClientState = {
  ...createOperatorProjectionState(),
  ...createOperatorChatUIState(),
  loading: false,
  realtimeState: "idle",
  session: {
    success: true,
    protocolVersion: 1,
    sessionToken: "tok-1",
    user,
    channels: [channel],
    groups: [],
    preferences: {},
  },
  status: {
    name: "CueCommX",
    version: "1.0",
    uptime: 1,
    connectedUsers: 1,
    maxUsers: 10,
    channels: 1,
    needsAdminSetup: false,
    protocolVersion: 1,
  },
};

function reduce(input: unknown, state: TestClientState = baseState) {
  return reduceOperatorSessionProjection(state, parseServerSignalingMessage(input));
}

describe("Operator-session projection", () => {
  it("projects session:ready into view and group state and clears stale errors", () => {
    const initial = { ...baseState, operatorSessionError: "stale" };
    const result = reduce(
      {
        type: "session:ready",
        payload: {
          protocolVersion: 1,
          connectedUsers: 3,
          user,
          channels: [channel],
          groups: [{ id: "grp-1", name: "Main", channelIds: ["chan-1"] }],
          operatorState: { talkChannelIds: [], listenChannelIds: [], talking: false },
        },
      },
      initial,
    );

    expect(result.state.groups).toEqual([{ id: "grp-1", name: "Main", channelIds: ["chan-1"] }]);
    expect(result.state.operatorState).toEqual({
      talkChannelIds: [],
      listenChannelIds: [],
      talking: false,
    });
    expect(result.state.session?.channels).toEqual([channel]);
    expect(result.state.status?.connectedUsers).toBe(3);
    expect(result.effects).toEqual([{ kind: "session-error-clear" }]);
  });

  it("tolerates session:ready and presence:update before login view state exists", () => {
    const initial: TestClientState = {
      ...createOperatorProjectionState(),
      ...createOperatorChatUIState(),
      loading: true,
      realtimeState: "idle",
    };
    const ready = reduce(
      {
        type: "session:ready",
        payload: {
          protocolVersion: 1,
          connectedUsers: 2,
          user,
          channels: [channel],
          groups: [],
          operatorState: { talkChannelIds: [], listenChannelIds: [], talking: false },
        },
      },
      initial,
    );
    expect(ready.state.session).toBeUndefined();
    expect(ready.state.status).toBeUndefined();
    expect(ready.state.groups).toEqual([]);
    expect(ready.effects).toEqual([{ kind: "session-error-clear" }]);
    expect(reduce({ type: "presence:update", payload: { connectedUsers: 5 } }, initial).state).toBe(
      initial,
    );
  });

  it("emits session-error effects without owning app error state", () => {
    const cleared = reduce(
      {
        type: "operator-state",
        payload: { talkChannelIds: ["chan-1"], listenChannelIds: [], talking: true },
      },
      { ...baseState, operatorSessionError: "stale" },
    );
    expect(cleared.state.operatorSessionError).toBe("stale");
    expect(cleared.state.operatorState?.talkChannelIds).toEqual(["chan-1"]);
    expect(cleared.effects).toEqual([{ kind: "session-error-clear" }]);

    const failed = reduce({
      type: "signal:error",
      payload: { code: "unauthorized", message: "Session expired" },
    });
    expect(failed.state).toBe(baseState);
    expect(failed.effects).toEqual([
      { kind: "session-error", message: "Session expired" },
      { kind: "session-revoked" },
    ]);

    const generic = reduce({ type: "signal:error", payload: { message: "Busy" } });
    expect(generic.effects).toEqual([{ kind: "session-error", message: "Busy" }]);
  });

  it("emits a force-muted cue carrying the protocol reason", () => {
    expect(reduce({ type: "force-muted", payload: { reason: "user" } }).effects).toEqual([
      { kind: "force-muted", reason: "user" },
    ]);
    expect(
      reduce({ type: "force-muted", payload: { reason: "channel", channelId: "chan-1" } }).effects,
    ).toEqual([{ kind: "force-muted", reason: "channel" }]);
  });

  it("projects call, signal, presence, recording, tally and IFB state changes", () => {
    const presence = reduce({ type: "presence:update", payload: { connectedUsers: 7 } });
    expect(presence.state.status?.connectedUsers).toBe(7);
    expect(
      reduce({ type: "online:users", payload: { users: [{ id: "u2", username: "Alex" }] } }).state
        .onlineUsers,
    ).toEqual([{ id: "u2", username: "Alex" }]);

    const allPage = reduce({
      type: "allpage:active",
      payload: { userId: "u2", username: "Alex" },
    });
    expect(allPage.state.allPageActive).toEqual({ userId: "u2", username: "Alex" });
    expect(allPage.effects).toEqual([{ kind: "allpage-active" }]);
    expect(reduce({ type: "allpage:inactive", payload: {} }).state.allPageActive).toBeUndefined();

    const incoming = reduce({
      type: "signal:incoming",
      payload: {
        signalId: "sig-1",
        signalType: "go",
        fromUserId: "u2",
        fromUsername: "Alex",
        targetChannelId: "chan-1",
      },
    });
    expect(incoming.state.incomingSignals).toEqual([
      {
        signalId: "sig-1",
        signalType: "go",
        fromUserId: "u2",
        fromUsername: "Alex",
        targetChannelId: "chan-1",
      },
    ]);
    expect(incoming.effects).toEqual([{ kind: "signal-incoming", signalType: "go" }]);
    expect(
      reduce({ type: "signal:cleared", payload: { signalId: "sig-1" } }, incoming.state).state
        .incomingSignals,
    ).toEqual([]);

    const call = reduce({
      type: "direct:incoming",
      payload: { callId: "call-1", fromUserId: "u2", fromUsername: "Alex" },
    });
    expect(call.state.incomingCall).toEqual({
      callId: "call-1",
      fromUserId: "u2",
      fromUsername: "Alex",
    });
    expect(call.effects).toEqual([{ kind: "direct-incoming" }]);

    expect(
      reduce({
        type: "direct:active",
        payload: { callId: "call-1", peerUserId: "u2", peerUsername: "Alex" },
      }).state.directCall,
    ).toEqual({ callId: "call-1", peerUserId: "u2", peerUsername: "Alex", state: "active" });
    expect(
      reduce({ type: "direct:ended", payload: { callId: "call-1", reason: "ended" } }).state
        .directCall,
    ).toBeNull();

    expect(
      reduce({
        type: "ifb:active",
        payload: { fromUserId: "u2", fromUsername: "Alex", duckLevel: 0.4 },
      }).state.ifbState,
    ).toEqual({ fromUserId: "u2", fromUsername: "Alex", duckLevel: 0.4 });
    expect(reduce({ type: "ifb:inactive", payload: {} }).state.ifbState).toBeNull();
    expect(
      reduce({ type: "recording:state", payload: { activeChannelIds: ["chan-1"] } }).state
        .recordingActiveIds,
    ).toEqual(["chan-1"]);
    expect(
      reduce({
        type: "tally:update",
        payload: { sources: [{ sourceId: "s1", sourceName: "Cam 1", state: "program" }] },
      }).state.tallySources,
    ).toEqual([{ sourceId: "s1", sourceName: "Cam 1", state: "program" }]);
  });

  it("appends remote chat messages, increments unread only when closed, and emits cues", () => {
    const result = reduce({ type: "chat:message", payload: chat });
    expect(result.state.chatMessages).toEqual({ "chan-1": [chat] });
    expect(result.state.unreadCounts).toEqual({ "chan-1": 1 });
    expect(result.effects).toEqual([
      { kind: "chat-sound" },
      { kind: "chat-alert", message: chat, channelName: "Program" },
    ]);
  });

  it("omits unread increment and alert for own messages and open channels", () => {
    const own = reduce({ type: "chat:message", payload: { ...chat, userId: "user-1" } });
    expect(own.state.unreadCounts).toEqual({});
    expect(own.effects).toEqual([]);

    const open = reduce({ type: "chat:message", payload: chat }, { ...baseState, chatOpen: "chan-1" });
    expect(open.state.unreadCounts).toEqual({});
    expect(open.effects).toEqual([{ kind: "chat-sound" }]);
  });

  it("dedupes chat messages already in state", () => {
    const first = reduce({ type: "chat:message", payload: chat });
    const second = reduce({ type: "chat:message", payload: chat }, first.state);
    expect(second.state.chatMessages).toEqual({ "chan-1": [chat] });
    expect(second.state.unreadCounts).toEqual({ "chan-1": 1 });
    expect(second.effects).toEqual([]);
  });

  it("replaces channel history and falls back to Chat for unknown channel names", () => {
    expect(
      reduce({ type: "chat:history", payload: { channelId: "chan-1", messages: [chat] } }).state
        .chatMessages,
    ).toEqual({ "chan-1": [chat] });

    const unknown = reduce({
      type: "chat:message",
      payload: { ...chat, channelId: "chan-99" },
    });
    expect(unknown.effects).toEqual([
      { kind: "chat-sound" },
      { kind: "chat-alert", message: { ...chat, channelId: "chan-99" }, channelName: "Chat" },
    ]);
  });

  it("leaves transport and media messages to their owning modules", () => {
    const messages = [
      { type: "auth:result", payload: { success: false, protocolVersion: 1 } },
      {
        type: "media:capabilities",
        payload: { requestId: "req-1", routerRtpCapabilities: { codecs: [] } },
      },
      { type: "admin:dashboard", payload: { users: [], channels: [], groups: [] } },
    ];
    for (const message of messages) {
      const result = reduce(message);
      expect(result.state).toBe(baseState);
      expect(result.effects).toEqual([]);
    }
  });

  it("resets server-derived state while preserving bootstrap, chat UI and view fields", () => {
    const active: TestClientState = {
      ...baseState,
      loading: true,
      groups: [{ id: "grp-1", name: "Main", channelIds: ["chan-1"] }],
      chatMessages: { "chan-1": [chat] },
      unreadCounts: { "chan-1": 1 },
      operatorSessionError: "stale",
    };
    const reset = resetOperatorSessionProjection(active);
    expect(reset.loading).toBe(true);
    expect(reset.groups).toEqual([]);
    expect(reset.chatMessages).toEqual({ "chan-1": [chat] });
    expect(reset.unreadCounts).toEqual({ "chan-1": 1 });
    expect(reset.operatorSessionError).toBe("stale");
    expect(reset.session).toEqual(baseState.session);
    expect(reset.status).toEqual(baseState.status);
  });
});

describe("Operator client store reducer", () => {
  it("chains queued messages atomically and accumulates their effects", () => {
    const store = {
      state: { ...createOperatorProjectionState(), ...createOperatorChatUIState(), loading: false, realtimeState: "idle" } as TestClientState,
      pendingEffects: [],
    };
    const first = operatorClientReducer(store, {
      type: "message",
      message: parseServerSignalingMessage({ type: "chat:message", payload: chat }),
    });
    const second = operatorClientReducer(first, {
      type: "message",
      message: parseServerSignalingMessage({ type: "chat:message", payload: chat }),
    });

    expect(second.state.chatMessages).toEqual({ "chan-1": [chat] });
    expect(second.state.unreadCounts).toEqual({ "chan-1": 1 });
    expect(second.pendingEffects).toEqual([
      { kind: "chat-sound" },
      { kind: "chat-alert", message: chat, channelName: "Chat" },
    ]);

    const drained = operatorClientReducer(second, { type: "effects-drained" });
    expect(drained.state).toBe(second.state);
    expect(drained.pendingEffects).toEqual([]);
    expect(operatorClientReducer(drained, { type: "effects-drained" })).toBe(drained);
  });

  it("preserves pending effects across view updates", () => {
    const store = {
      state: { ...createOperatorProjectionState(), ...createOperatorChatUIState(), loading: true, realtimeState: "idle" } as TestClientState,
      pendingEffects: [],
    };
    const afterMessage = operatorClientReducer(store, {
      type: "message",
      message: parseServerSignalingMessage({
        type: "allpage:active",
        payload: { userId: "u2", username: "Alex" },
      }),
    });
    const afterSet = operatorClientReducer(afterMessage, {
      type: "set",
      update: (current) => ({ ...current, loading: false }),
    });
    expect(afterSet.state.loading).toBe(false);
    expect(afterSet.state.allPageActive).toEqual({ userId: "u2", username: "Alex" });
    expect(afterSet.pendingEffects).toEqual([{ kind: "allpage-active" }]);

    const replaced = operatorClientReducer(afterSet, {
      type: "set",
      update: { ...afterSet.state, loading: true },
    });
    expect(replaced.state.loading).toBe(true);
    expect(replaced.pendingEffects).toEqual([{ kind: "allpage-active" }]);
  });

  it("emits connection-lost only on a connected-to-disconnected transition", () => {
    const connected = operatorClientReducer(
      { state: { ...baseState, realtimeState: "idle" }, pendingEffects: [] },
      { type: "connection-state", realtimeState: "connected" },
    );
    expect(connected.pendingEffects).toEqual([]);
    const dropped = operatorClientReducer(connected, {
      type: "connection-state",
      realtimeState: "reconnecting",
    });
    expect(dropped.state.realtimeState).toBe("reconnecting");
    expect(dropped.pendingEffects).toEqual([{ kind: "connection-lost" }]);
    const stillDown = operatorClientReducer(dropped, {
      type: "connection-state",
      realtimeState: "idle",
    });
    expect(stillDown.pendingEffects).toEqual([{ kind: "connection-lost" }]);
  });

  it("resets projection and drops pending effects atomically", () => {
    const store: OperatorClientStore<TestClientState> = {
      state: {
        ...baseState,
        chatMessages: { "chan-1": [chat] },
        chatOpen: "chan-1",
        unreadCounts: { "chan-1": 3 },
      },
      pendingEffects: [],
    };
    const afterMessage = operatorClientReducer(store, {
      type: "message",
      message: parseServerSignalingMessage({
        type: "allpage:active",
        payload: { userId: "u2", username: "Alex" },
      }),
    });
    const reset = operatorClientReducer(afterMessage, { type: "reset-projection" });
    expect(reset.pendingEffects).toEqual([]);
    expect(reset.state.chatMessages).toEqual({ "chan-1": [chat] });
    expect(reset.state.chatOpen).toBe("chan-1");
    expect(reset.state.unreadCounts).toEqual({ "chan-1": 3 });
    expect(reset.state.allPageActive).toBeUndefined();
    expect(reset.state.session).toEqual(baseState.session);
    expect(reset.state.status).toEqual(baseState.status);
    expect(reset.state.loading).toBe(false);

    const replaced = operatorClientReducer(afterMessage, {
      type: "replace",
      update: () => ({
        ...createOperatorProjectionState(),
        ...createOperatorChatUIState(),
        loading: true,
        realtimeState: "idle",
        session: undefined,
        status: undefined,
      }),
    });
    expect(replaced.pendingEffects).toEqual([]);
    expect(replaced.state.chatMessages).toEqual({});
    expect(replaced.state.chatOpen).toBeNull();
    expect(replaced.state.unreadCounts).toEqual({});
    expect(replaced.state.session).toBeUndefined();
    expect(replaced.state.loading).toBe(true);
  });
});
