import type {
  AllPageActiveMessage,
  AuthSuccessResponse,
  CallSignalType,
  ChatMessagePayload,
  DirectCallActiveMessage,
  DirectCallIncomingMessage,
  GroupInfo,
  IFBActiveMessage,
  OnlineUsersMessage,
  OperatorState,
  ServerSignalingMessage,
  SignalReceivedMessage,
  StatusResponse,
  TallySourceState,
} from "@cuecommx/protocol";

import type { RealtimeConnectionState } from "./realtime-client.js";

export type OperatorActiveCall = DirectCallActiveMessage["payload"] & {
  readonly state: "requesting" | "ringing" | "active";
};

/** Authenticated session and server status: owned by app bootstrap, never reset on disconnect. */
export interface OperatorBootstrapState {
  readonly session?: AuthSuccessResponse;
  readonly status?: StatusResponse;
}

/** Session-scoped chat UI: reset on sign-out, preserved across transient disconnects. */
export interface OperatorChatUIState {
  readonly chatMessages: Record<string, ChatMessagePayload[]>;
  readonly chatOpen: string | null;
  readonly unreadCounts: Record<string, number>;
}

/** Transient live slices replaced on re-bootstrap, reset on disconnect. */
export interface OperatorProjectionState {
  readonly operatorState?: OperatorState;
  readonly groups: GroupInfo[];
  readonly onlineUsers: OnlineUsersMessage["payload"]["users"];
  readonly allPageActive: AllPageActiveMessage["payload"] | undefined;
  readonly incomingSignals: SignalReceivedMessage["payload"][];
  readonly incomingCall: DirectCallIncomingMessage["payload"] | null;
  readonly directCall: OperatorActiveCall | null;
  readonly ifbState: IFBActiveMessage["payload"] | null;
  readonly recordingActiveIds: string[];
  readonly tallySources: TallySourceState[];
}

export type OperatorSessionClientState = OperatorProjectionState &
  OperatorChatUIState &
  OperatorBootstrapState & { readonly realtimeState: RealtimeConnectionState };

/** Platform-neutral presentation cues; each operator client interprets them. */
export type OperatorSessionEffect =
  | { readonly kind: "force-muted"; readonly reason: "user" | "channel" }
  | { readonly kind: "session-error"; readonly message: string }
  | { readonly kind: "session-error-clear" }
  | { readonly kind: "allpage-active" }
  | { readonly kind: "signal-incoming"; readonly signalType: CallSignalType }
  | { readonly kind: "connection-lost" }
  | { readonly kind: "direct-incoming" }
  | { readonly kind: "chat-sound" }
  | {
      readonly kind: "chat-alert";
      readonly message: ChatMessagePayload;
      readonly channelName: string;
    }
  | { readonly kind: "session-revoked" };

export interface OperatorSessionProjectionResult<S> {
  readonly state: S;
  readonly effects: readonly OperatorSessionEffect[];
}

/** State + queued presentation cues for one React client store. */
export interface OperatorClientStore<S extends object> {
  readonly state: S;
  readonly pendingEffects: readonly OperatorSessionEffect[];
}

export type OperatorStateUpdate<S extends object> = S | ((current: S) => S);

export type OperatorClientAction<S extends object> =
  | { readonly type: "message"; readonly message: ServerSignalingMessage }
  | { readonly type: "connection-state"; readonly realtimeState: RealtimeConnectionState }
  | { readonly type: "set"; readonly update: OperatorStateUpdate<S> }
  | { readonly type: "reset-projection" }
  | { readonly type: "replace"; readonly update: (current: S) => S }
  | { readonly type: "effects-drained" };

export function createOperatorProjectionState(): OperatorProjectionState {
  return {
    operatorState: undefined,
    groups: [],
    onlineUsers: [],
    allPageActive: undefined,
    incomingSignals: [],
    incomingCall: null,
    directCall: null,
    ifbState: null,
    recordingActiveIds: [],
    tallySources: [],
  };
}

export function createOperatorChatUIState(): OperatorChatUIState {
  return { chatMessages: {}, chatOpen: null, unreadCounts: {} };
}

/** Restore transient live slices while preserving bootstrap, chat UI and app view state. */
export function resetOperatorSessionProjection<S extends OperatorProjectionState>(state: S): S {
  return { ...state, ...createOperatorProjectionState() };
}

/** Pure store reducer: message transitions and presentation cues are computed together. */
export function operatorClientReducer<S extends OperatorSessionClientState>(
  current: OperatorClientStore<S>,
  action: OperatorClientAction<S>,
): OperatorClientStore<S> {
  switch (action.type) {
    case "message": {
      const { state, effects } = reduceOperatorSessionProjection(current.state, action.message);
      return { state, pendingEffects: [...current.pendingEffects, ...effects] };
    }
    case "connection-state": {
      const lost =
        current.state.realtimeState === "connected" && action.realtimeState !== "connected";
      return {
        state: { ...current.state, realtimeState: action.realtimeState },
        pendingEffects: lost
          ? [...current.pendingEffects, { kind: "connection-lost" }]
          : current.pendingEffects,
      };
    }
    case "set": {
      const state =
        typeof action.update === "function" ? action.update(current.state) : action.update;
      return { ...current, state };
    }
    case "reset-projection":
      return { state: resetOperatorSessionProjection(current.state), pendingEffects: [] };
    case "replace":
      return { state: action.update(current.state), pendingEffects: [] };
    case "effects-drained":
      return current.pendingEffects.length > 0 ? { ...current, pendingEffects: [] } : current;
  }
}

/**
 * Apply one server message to Operator client state, returning the next state
 * and presentation cues for the calling operator client.
 */
export function reduceOperatorSessionProjection<S extends OperatorSessionClientState>(
  state: S,
  message: ServerSignalingMessage,
): OperatorSessionProjectionResult<S> {
  let next: S = state;
  const effects: OperatorSessionEffect[] = [];

  switch (message.type) {
    case "session:ready":
      next = {
        ...state,
        groups: message.payload.groups,
        operatorState: message.payload.operatorState,
        ...(state.session
          ? {
              session: {
                ...state.session,
                channels: message.payload.channels,
                user: message.payload.user,
              },
            }
          : {}),
        ...(state.status
          ? { status: { ...state.status, connectedUsers: message.payload.connectedUsers } }
          : {}),
      };
      effects.push({ kind: "session-error-clear" });
      break;

    case "presence:update":
      if (state.status) {
        next = {
          ...state,
          status: { ...state.status, connectedUsers: message.payload.connectedUsers },
        };
      }
      break;

    case "operator-state":
      next = { ...state, operatorState: message.payload };
      effects.push({ kind: "session-error-clear" });
      break;

    case "signal:error":
      effects.push({ kind: "session-error", message: message.payload.message });
      if (message.payload.code === "unauthorized") {
        effects.push({ kind: "session-revoked" });
      }
      break;

    case "force-muted":
      effects.push({ kind: "force-muted", reason: message.payload.reason });
      break;

    case "allpage:active":
      next = { ...state, allPageActive: message.payload };
      effects.push({ kind: "allpage-active" });
      break;

    case "allpage:inactive":
      next = { ...state, allPageActive: undefined };
      break;

    case "signal:incoming":
      next = { ...state, incomingSignals: [...state.incomingSignals, message.payload] };
      effects.push({ kind: "signal-incoming", signalType: message.payload.signalType });
      break;

    case "signal:cleared":
      next = {
        ...state,
        incomingSignals: state.incomingSignals.filter(
          (signal) => signal.signalId !== message.payload.signalId,
        ),
      };
      break;

    case "online:users":
      next = { ...state, onlineUsers: message.payload.users };
      break;

    case "direct:incoming":
      next = { ...state, incomingCall: message.payload };
      effects.push({ kind: "direct-incoming" });
      break;

    case "direct:active":
      next = {
        ...state,
        incomingCall: null,
        directCall: { ...message.payload, state: "active" },
      };
      break;

    case "direct:ended":
      next = { ...state, directCall: null, incomingCall: null };
      break;

    case "ifb:active":
      next = { ...state, ifbState: message.payload };
      break;

    case "ifb:inactive":
      next = { ...state, ifbState: null };
      break;

    case "chat:message": {
      const chat = message.payload;
      if (state.chatMessages[chat.channelId]?.some((existing) => existing.id === chat.id)) {
        break;
      }
      const isOwn = chat.userId === state.session?.user.id;
      const chatOpen = state.chatOpen === chat.channelId;
      const channelName =
        state.session?.channels.find((channel) => channel.id === chat.channelId)?.name ?? "Chat";
      next = {
        ...state,
        chatMessages: {
          ...state.chatMessages,
          [chat.channelId]: [...(state.chatMessages[chat.channelId] ?? []), chat],
        },
        unreadCounts:
          !isOwn && !chatOpen
            ? {
                ...state.unreadCounts,
                [chat.channelId]: (state.unreadCounts[chat.channelId] ?? 0) + 1,
              }
            : state.unreadCounts,
      };
      if (!isOwn) effects.push({ kind: "chat-sound" });
      if (!isOwn && !chatOpen) {
        effects.push({ kind: "chat-alert", message: chat, channelName });
      }
      break;
    }

    case "chat:history":
      next = {
        ...state,
        chatMessages: {
          ...state.chatMessages,
          [message.payload.channelId]: message.payload.messages,
        },
      };
      break;

    case "recording:state":
      next = { ...state, recordingActiveIds: message.payload.activeChannelIds };
      break;

    case "tally:update":
      next = { ...state, tallySources: message.payload.sources };
      break;

    default:
      break;
  }

  return { state: next, effects };
}
