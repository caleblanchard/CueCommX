import type { IncomingMessage, Server as HttpServer } from "node:http";
import type { Server as HttpsServer } from "node:https";
import type { Socket } from "node:net";

import {
  parseClientSignalingMessage,
  type CallSignalType,
  type ClientSignalingMessage,
  type ConnectionQuality,
  type OperatorState,
  type PreflightStatus,
  type ServerSignalingMessage,
  type TallySourceState,
} from "@cuecommx/protocol";
import { WebSocket, WebSocketServer, type RawData } from "ws";

import type { SessionResolver } from "../auth/session-authority.js";
import type { MediaRequestMessage, RealtimeMediaService } from "../media/service.js";
import type { TallyService } from "../tally/service.js";

import { ChannelChatModule } from "./channel-chat.js";
import { CloseCodes } from "./close-codes.js";
import {
  ConnectionRegistry,
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  isUsableMediaHost,
  parseRequestHost,
  resolveMediaHost,
  sendWebSocketMessage,
  type ConnectionRecord,
} from "./connections.js";
import { MediaRoutingModule } from "./media-routing.js";
import { OperatorSessionCoordination } from "./operator-session-coordination.js";
import { OperatorSessionOutcomeDispatcher } from "./outcome-dispatcher.js";
import type {
  OperatorSessionCommand,
  OperatorSessionDetachReason,
  OutcomeAdapters,
  RejectionCode,
} from "./types.js";
import {
  buildStreamDeckPublicState,
  type StreamDeckPublicState,
} from "./projections.js";
import { buildSignalError } from "./signal-error.js";

export interface RealtimeServiceOptions extends OutcomeAdapters {
  heartbeatIntervalMs?: number;
  maxUsers?: number;
  mediaService?: RealtimeMediaService;
  path?: string;
  sessionResolver: SessionResolver;
  tallyService?: TallyService;
}

const DEFAULT_PATH = "/ws";

export class RealtimeService {
  private readonly chat = new ChannelChatModule();

  private closing = false;

  private readonly connections: ConnectionRegistry;

  private readonly coordination: OperatorSessionCoordination;

  private readonly mediaRouting: MediaRoutingModule;

  private readonly outcomes: OperatorSessionOutcomeDispatcher;

  private readonly path: string;

  private readonly server = new WebSocketServer({ noServer: true });

  constructor(private readonly options: RealtimeServiceOptions) {
    this.coordination = new OperatorSessionCoordination({
      database: options.database,
      maxUsers: options.maxUsers,
      sessionResolver: options.sessionResolver,
    });
    this.mediaRouting = new MediaRoutingModule({
      mediaService: options.mediaService,
    });
    this.path = options.path ?? DEFAULT_PATH;
    this.connections = new ConnectionRegistry(
      options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS,
    );
    this.outcomes = new OperatorSessionOutcomeDispatcher({
      connections: this.connections,
      coordination: this.coordination,
      database: options.database,
      mediaRouting: this.mediaRouting,
      onStateChange: options.onStateChange,
      oscService: options.oscService,
      recordingService: options.recordingService,
    });
    this.server.on("connection", (socket: WebSocket, request: IncomingMessage) =>
      this.handleConnection(socket, request),
    );

    if (options.tallyService) {
      options.tallyService.on("update", (sources) => {
        this.broadcastTallyUpdate(sources);
      });
    }
  }

  attach(server: HttpServer | HttpsServer): void {
    server.on("upgrade", this.handleUpgrade);
    this.connections.startHeartbeat();
  }

  async close(): Promise<void> {
    this.closing = true;

    this.connections.stopHeartbeat();
    this.outcomes.clearTimers();

    const closingConnections = this.connections.values();

    for (const connection of closingConnections) {
      connection.socket.close(CloseCodes.serverShutdown, "server shutdown");
    }

    await Promise.all(closingConnections.map((connection) =>
      this.cleanupConnection(connection.socket, "shutdown"),
    ));
    this.connections.clear();
    await this.outcomes.drain();

    await new Promise<void>((resolve, reject) => {
      this.server.close((error?: Error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      });
    });

    await this.options.mediaService?.close();
  }

  async forceMuteUser(userId: string): Promise<void> {
    await this.outcomes.apply(() => this.coordination.admin({
      at: Date.now(),
      command: { type: "force-mute-user", targetUserId: userId },
    }));
  }

  getConnectedUserIds(): string[] {
    return this.coordination.getConnectedUserIds();
  }

  getConnectedUsersCount(): number {
    return this.getConnectedUserIds().length;
  }

  getPublicState(): StreamDeckPublicState {
    return buildStreamDeckPublicState(this.options.database, this.coordination.readProjectionSnapshot());
  }

  async disconnectAllUsers(
    reason: string = "Disconnected by server",
    detachReason: OperatorSessionDetachReason = "disconnect",
  ): Promise<void> {
    const connections = this.connections.authenticated();
    await Promise.all(connections.map((connection) =>
      this.disconnectConnection(connection, reason, detachReason),
    ));
  }

  async disconnectSession(
    sessionToken: string,
    reason: string = "Session revoked",
    detachReason: OperatorSessionDetachReason = "revoked",
  ): Promise<void> {
    const connections = this.connections.values().filter(
      (connection) => connection.sessionToken === sessionToken,
    );
    await Promise.all(connections.map((connection) =>
      this.disconnectConnection(connection, reason, detachReason),
    ));
  }

  async disconnectUser(userId: string, reason: string = "Disconnected by admin"): Promise<void> {
    const connections = this.connections.values().filter((connection) => {
      if (!connection.sessionToken) {
        return false;
      }

      return this.coordination.readSessionSummary(connection.sessionToken)?.userId === userId;
    });
    await Promise.all(connections.map((connection) =>
      this.disconnectConnection(connection, reason, "revoked"),
    ));
  }

  async refreshAllSessions(): Promise<void> {
    await this.outcomes.apply(() => this.coordination.lifecycle({
      at: Date.now(),
      change: { type: "all.refresh" },
    }));
  }

  async refreshUserSessions(userId: string): Promise<void> {
    await this.outcomes.apply(() => this.coordination.lifecycle({
      at: Date.now(),
      change: { type: "user.refresh", userId },
    }));
  }

  async startChannelRecording(channelId: string): Promise<void> {
    const recordingService = this.options.recordingService;
    if (!recordingService) return;

    const channel = this.options.database.listChannels().find((entry) => entry.id === channelId);
    if (!channel) return;

    await recordingService.startRecording(channelId, channel.name);
    this.broadcastRecordingState();
  }

  async stopChannelRecording(
    channelId: string,
  ): Promise<{ durationMs: number; filePath: string } | undefined> {
    const recordingService = this.options.recordingService;
    if (!recordingService) return undefined;

    const result = await recordingService.stopRecording(channelId);
    this.broadcastRecordingState();
    return result;
  }

  async unlatchChannel(channelId: string): Promise<void> {
    await this.outcomes.apply(() => this.coordination.admin({
      at: Date.now(),
      command: { channelId, type: "unlatch-channel" },
    }));
  }

  private getActiveRecordingChannelIds(): string[] {
    return this.options.recordingService?.getActiveRecordings().map((recording) => recording.channelId) ?? [];
  }

  broadcastRecordingState(): void {
    this.connections.broadcast({
      type: "recording:state",
      payload: { activeChannelIds: this.getActiveRecordingChannelIds() },
    });
  }

  broadcastTallyUpdate(sources: TallySourceState[]): void {
    this.connections.broadcast({
      type: "tally:update",
      payload: { sources },
    });
  }

  private cleanupConnection(
    socket: WebSocket,
    detachReason?: OperatorSessionDetachReason,
  ): Promise<void> {
    const connection = this.connections.get(socket);

    if (!connection) {
      return Promise.resolve();
    }

    if (connection.cleanupPromise) {
      return connection.cleanupPromise;
    }

    connection.cleanupPromise = this.finishConnectionCleanup(
      socket,
      connection,
      detachReason ?? this.resolveDetachReason(connection),
    );
    return connection.cleanupPromise;
  }

  private resolveDetachReason(connection: ConnectionRecord): OperatorSessionDetachReason {
    if (this.closing) {
      return "shutdown";
    }

    return connection.detachReason ?? "disconnect";
  }

  private async finishConnectionCleanup(
    socket: WebSocket,
    connection: ConnectionRecord,
    detachReason: OperatorSessionDetachReason,
  ): Promise<void> {
    if (this.connections.get(socket) !== connection) {
      return;
    }

    this.connections.delete(socket);

    const sessionToken = connection.sessionToken;
    if (!sessionToken) {
      return;
    }

    if (this.connections.findSocketBySessionToken(sessionToken)) {
      return;
    }

    try {
      await this.outcomes.apply(() => this.coordination.lifecycle({
        at: Date.now(),
        change: {
          reason: detachReason,
          sessionToken,
          type: "session.detach",
        },
      }));
    } catch (error) {
      console.error("[Operator session] Failed to clean up operator session:", error);
    }
  }

  private async disconnectConnection(
    connection: ConnectionRecord,
    reason: string,
    detachReason: OperatorSessionDetachReason,
  ): Promise<void> {
    try {
      await this.cleanupConnection(connection.socket, detachReason);
    } finally {
      if (
        connection.socket.readyState === WebSocket.OPEN ||
        connection.socket.readyState === WebSocket.CONNECTING
      ) {
        connection.socket.close(CloseCodes.forbidden, reason);
      }
    }
  }

  private handleConnection(socket: WebSocket, request?: IncomingMessage): void {
    const connection = this.connections.add(socket, parseRequestHost(request?.headers.host));
    const handleSocketEnd = (): void => {
      void this.cleanupConnection(socket).catch((error) => {
        console.error("[Operator session] Failed to clean up socket:", error);
      });
    };

    socket.on("close", handleSocketEnd);
    socket.on("error", handleSocketEnd);
    socket.on("message", (payload: RawData) => {
      void this.handleMessage(connection, payload);
    });
    socket.on("pong", () => {
      connection.isAlive = true;
    });
  }

  private async handleMediaRequest(
    sessionToken: string,
    parsed: MediaRequestMessage,
  ): Promise<void> {
    await this.outcomes.apply(() => this.mediaRouting.handleRequest(
      {
        message: parsed,
        sessionToken,
      },
      (currentSessionToken) => this.coordination.readMediaRoutingContext(currentSessionToken),
    ));
  }

  private async handleMessage(connection: ConnectionRecord, payload: RawData): Promise<void> {
    try {
      const parsed = parseClientSignalingMessage(JSON.parse(payload.toString()));

      if (parsed.type === "session:authenticate") {
        await this.handleSessionAuthenticate(connection, parsed.payload.sessionToken);
        return;
      }

      if (!connection.sessionToken) {
        this.sendSignalError(connection.socket, "unauthorized", "Authenticate the realtime session first.");
        return;
      }

      if (parsed.type === "chat:send") {
        await this.handleChatSend(connection.sessionToken, connection.socket, parsed.payload);
        return;
      }

      if (this.isMediaRequestMessage(parsed)) {
        await this.handleMediaRequest(connection.sessionToken, parsed);
        return;
      }

      const command = this.toOperatorSessionCommand(parsed);

      if (!command) {
        this.sendSignalError(connection.socket, "invalid-message", "That realtime message is not supported.");
        return;
      }

      const sessionToken = connection.sessionToken;
      await this.outcomes.apply(() => this.coordination.command({
        actorSessionToken: sessionToken,
        at: Date.now(),
        command,
      }));
    } catch (error) {
      this.sendSignalError(
        connection.socket,
        "invalid-message",
        error instanceof Error ? error.message : "Unable to parse realtime message.",
      );
    }
  }

  private toOperatorSessionCommand(
    message: ClientSignalingMessage,
  ): OperatorSessionCommand | undefined {
    switch (message.type) {
      case "listen:toggle":
        return {
          channelId: message.payload.channelId,
          listening: message.payload.listening,
          type: "listen.set",
        };
      case "talk:start":
        return {
          channelIds: [...message.payload.channelIds],
          type: "talk.start",
        };
      case "talk:stop":
        return {
          channelIds: [...message.payload.channelIds],
          type: "talk.stop",
        };
      case "quality:report":
        return {
          quality: message.payload,
          type: "quality.report",
        };
      case "preflight:result":
        return {
          status: message.payload.status,
          type: "preflight.report",
        };
      case "allpage:start":
        return { type: "all-page.start" };
      case "allpage:stop":
        return { type: "all-page.stop" };
      case "signal:send":
        return {
          signalType: message.payload.signalType,
          targetChannelId: message.payload.targetChannelId,
          targetUserId: message.payload.targetUserId,
          type: "signal.send",
        };
      case "signal:ack":
        return {
          signalId: message.payload.signalId,
          type: "signal.ack",
        };
      case "direct:request":
        return {
          targetUserId: message.payload.targetUserId,
          type: "direct-call.request",
        };
      case "direct:accept":
        return {
          callId: message.payload.callId,
          type: "direct-call.accept",
        };
      case "direct:reject":
        return {
          callId: message.payload.callId,
          type: "direct-call.reject",
        };
      case "direct:end":
        return {
          callId: message.payload.callId,
          type: "direct-call.end",
        };
      case "ifb:start":
        return {
          targetUserId: message.payload.targetUserId,
          type: "ifb.start",
        };
      case "ifb:stop":
        return { type: "ifb.stop" };
      default:
        return undefined;
    }
  }

  private async handleChatSend(
    sessionToken: string,
    socket: WebSocket,
    payload: { channelId: string; text: string },
  ): Promise<void> {
    const actor = this.coordination.readSessionSummary(sessionToken);

    if (!actor) {
      this.sendSignalError(socket, "unauthorized", "Authenticate the realtime session first.");
      return;
    }

    await this.outcomes.apply(() => this.chat.command({
      actor,
      at: Date.now(),
      channelId: payload.channelId,
      recipients: this.coordination.readSessionSummaries(),
      text: payload.text,
    }));
  }

  private readonly handleUpgrade = (
    request: IncomingMessage,
    socket: Socket,
    head: Buffer,
  ): void => {
    const requestUrl = new URL(request.url ?? "/", "http://127.0.0.1");

    if (requestUrl.pathname !== this.path) {
      socket.destroy();
      return;
    }

    this.server.handleUpgrade(request, socket, head, (websocket: WebSocket) => {
      this.server.emit("connection", websocket, request);
    });
  };

  private async handleSessionAuthenticate(connection: ConnectionRecord, sessionToken: string): Promise<void> {
    if (connection.authenticationAttempted) {
      await connection.authenticationPromise;
      return;
    }

    connection.authenticationAttempted = true;
    const authenticationPromise = this.authenticateConnection(connection, sessionToken);
    connection.authenticationPromise = authenticationPromise;

    try {
      await authenticationPromise;
    } finally {
      if (connection.authenticationPromise === authenticationPromise) {
        connection.authenticationPromise = undefined;
      }
    }
  }

  private async authenticateConnection(connection: ConnectionRecord, sessionToken: string): Promise<void> {
    if (!this.isConnectionActive(connection)) {
      return;
    }

    const connectHost = isUsableMediaHost(connection.requestHost)
      ? await resolveMediaHost(connection.requestHost)
      : undefined;

    if (!this.isConnectionActive(connection)) {
      return;
    }

    await this.outcomes.apply(() => {
      if (!this.isConnectionActive(connection)) {
        return undefined;
      }

      const result = this.coordination.lifecycle({
        at: Date.now(),
        change: {
          connectHost,
          sessionToken,
          type: "session.attach",
        },
      });

      if (result.decision !== "rejected") {
        connection.sessionToken = sessionToken;
      }

      return result;
    }, {
      sessionToken,
      socket: connection.socket,
    });

    if (connection.sessionToken !== sessionToken || !this.isConnectionActive(connection)) {
      return;
    }

    this.sendChatHistory(sessionToken, connection.socket);
    this.sendBootstrapState(connection.socket);
  }

  private isConnectionActive(connection: ConnectionRecord): boolean {
    return (
      !this.closing &&
      this.connections.get(connection.socket) === connection &&
      (connection.socket.readyState === WebSocket.OPEN || connection.socket.readyState === WebSocket.CONNECTING)
    );
  }

  private isMediaRequestMessage(message: ClientSignalingMessage): message is MediaRequestMessage {
    return (
      message.type === "media:capabilities:get" ||
      message.type === "media:transport:create" ||
      message.type === "media:transport:connect" ||
      message.type === "media:producer:create" ||
      message.type === "media:producer:close" ||
      message.type === "media:consumer:resume"
    );
  }

  private sendBootstrapState(socket: WebSocket): void {
    const tallySources = this.options.tallyService?.getSources() ?? [];
    if (tallySources.length > 0) {
      sendWebSocketMessage(socket, {
        type: "tally:update",
        payload: { sources: tallySources },
      });
    }

    const recordingActiveIds = this.getActiveRecordingChannelIds();
    if (recordingActiveIds.length > 0) {
      sendWebSocketMessage(socket, {
        type: "recording:state",
        payload: { activeChannelIds: recordingActiveIds },
      });
    }

    const projection = this.coordination.readProjectionSnapshot();
    if (projection.allPage) {
      sendWebSocketMessage(socket, {
        type: "allpage:active",
        payload: {
          userId: projection.allPage.userId,
          username: projection.allPage.username,
        },
      });
    }
  }

  private sendChatHistory(sessionToken: string, socket: WebSocket): void {
    const participant = this.coordination.readSessionSummary(sessionToken);

    if (!participant) {
      return;
    }

    for (const step of this.chat.bootstrap(participant)) {
      sendWebSocketMessage(socket, step.message);
    }
  }

  private sendSignalError(target: WebSocket, code: RejectionCode, message: string, requestId?: string): void {
    sendWebSocketMessage(target, buildSignalError(code, message, requestId));
  }
}
