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
import { DatabaseService } from "../db/database.js";
import type { MediaRequestMessage, RealtimeMediaService } from "../media/service.js";
import type { OscService } from "../osc/service.js";
import type { RecordingService } from "../recording/service.js";
import type { TallyService } from "../tally/service.js";

import { ChannelChatModule } from "./channel-chat.js";
import { CloseCodes } from "./close-codes.js";
import {
  ConnectionRegistry,
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  isUsableMediaHost,
  parseRequestHost,
  resolveMediaHost,
  type ConnectionRecord,
} from "./connections.js";
import { MediaRoutingModule } from "./media-routing.js";
import { OperatorSessionCoordination } from "./operator-session-coordination.js";
import type {
  OperatorSessionCommand,
  OperatorSessionCoordinationResult,
  OperatorSessionCoordinationStep,
  OperatorSessionDetachReason,
  OperatorSessionLifecycleChange,
  RejectionCode,
  TimerType,
} from "./types.js";
import {
  buildAdminDashboardSnapshot,
  buildStreamDeckPublicState,
  type StreamDeckPublicState,
} from "./projections.js";
import { buildSignalError } from "./signal-error.js";

export interface RealtimeServiceOptions {
  database: DatabaseService;
  heartbeatIntervalMs?: number;
  maxUsers?: number;
  mediaService?: RealtimeMediaService;
  oscService?: OscService;
  path?: string;
  recordingService?: RecordingService;
  sessionResolver: SessionResolver;
  tallyService?: TallyService;
  onStateChange?: () => void;
}

const DEFAULT_PATH = "/ws";

export class RealtimeService {
  private readonly chat = new ChannelChatModule();

  private closing = false;

  private readonly connections: ConnectionRegistry;

  private readonly coordination: OperatorSessionCoordination;

  private readonly mediaRouting: MediaRoutingModule;

  private outcomeQueue: Promise<void> = Promise.resolve();

  private readonly path: string;

  private readonly server = new WebSocketServer({ noServer: true });

  private readonly timers: Record<TimerType, Map<string, ReturnType<typeof setTimeout>>> = {
    "direct-call-timeout": new Map(),
    "signal-expire": new Map(),
  };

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
    this.clearAllTimers();

    const closingConnections = this.connections.values();

    for (const connection of closingConnections) {
      connection.socket.close(CloseCodes.serverShutdown, "server shutdown");
    }

    await Promise.all(closingConnections.map((connection) =>
      this.cleanupConnection(connection.socket, "shutdown"),
    ));
    this.connections.clear();
    await this.outcomeQueue;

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
    await this.enqueueOutcome(() => this.coordination.admin({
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
    await this.enqueueOutcome(() => this.coordination.lifecycle({
      at: Date.now(),
      change: { type: "all.refresh" },
    }));
  }

  async refreshUserSessions(userId: string): Promise<void> {
    await this.enqueueOutcome(() => this.coordination.lifecycle({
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
    await this.enqueueOutcome(() => this.coordination.admin({
      at: Date.now(),
      command: { channelId, type: "unlatch-channel" },
    }));
  }

  private getActiveRecordingChannelIds(): string[] {
    return this.options.recordingService?.getActiveRecordings().map((recording) => recording.channelId) ?? [];
  }

  broadcastRecordingState(): void {
    this.broadcast({
      type: "recording:state",
      payload: { activeChannelIds: this.getActiveRecordingChannelIds() },
    });
  }

  broadcastTallyUpdate(sources: TallySourceState[]): void {
    this.broadcast({
      type: "tally:update",
      payload: { sources },
    });
  }

  private applyAuditStep(step: Extract<OperatorSessionCoordinationStep, { adapter: "audit" }>): void {
    try {
      this.options.database.logEvent({
        channel_id: step.channelId,
        details: step.details,
        event_type: step.eventType,
        user_id: step.userId,
        username: step.username,
      });
    } catch {
      // never crash
    }
  }

  private applyOscStep(step: Extract<OperatorSessionCoordinationStep, { adapter: "osc" }>): void {
    try {
      const oscService = this.options.oscService;
      if (!oscService) {
        return;
      }

      switch (step.kind) {
        case "all-page-start":
          oscService.notifyAllPageStart(step.username);
          return;
        case "all-page-stop":
          oscService.notifyAllPageStop();
          return;
        case "user-online":
          oscService.notifyUserOnline(step.userId, step.username);
          return;
        case "user-offline":
          oscService.notifyUserOffline(step.userId, step.username);
          return;
        case "user-talking":
          oscService.notifyUserTalking(step.userId, step.channelId);
          return;
        case "user-stopped":
          oscService.notifyUserStopped(step.userId, step.channelIds);
          return;
      }
    } catch {
      // never crash
    }
  }

  private enqueueOutcome(
    factory: () => OperatorSessionCoordinationResult | undefined,
    authContext?: { sessionToken: string; socket: WebSocket },
  ): Promise<void> {
    const operation = this.outcomeQueue.then(async () => {
      const result = factory();

      if (!result) {
        return;
      }

      await this.applyOutcomeSteps(result, authContext);
    });

    this.outcomeQueue = operation.then(
      () => undefined,
      () => undefined,
    );

    return operation;
  }

  private applyStep(
    step: OperatorSessionCoordinationStep,
    authContext?: { sessionToken: string; socket: WebSocket },
  ): void {
    switch (step.adapter) {
      case "transport":
        this.applyTransportStep(step, authContext);
        return;
      case "audit":
        this.applyAuditStep(step);
        return;
      case "osc":
        this.applyOscStep(step);
        return;
      case "projection":
        this.applyProjectionStep(step);
        return;
      case "recording":
        this.applyRecordingStep(step);
        return;
      case "timer":
        this.applyTimerStep(step);
        return;
      case "media-routing":
        // Applied asynchronously by applyOutcomeSteps so media failures can close the session.
        return;
    }
  }

  private async applyOutcomeSteps(
    result: OperatorSessionCoordinationResult,
    authContext?: { sessionToken: string; socket: WebSocket },
  ): Promise<void> {
    let mediaFailure: { message: string; sessionToken: string } | undefined;

    for (const step of result.steps) {
      if (step.adapter !== "media-routing") {
        this.applyStep(step, authContext);
        continue;
      }

      const mediaResult = await this.mediaRouting.applyCoordinationStep(
        step,
        (sessionToken) => this.coordination.readMediaRoutingContext(sessionToken),
      );

      for (const mediaStep of mediaResult.steps) {
        this.applyStep(mediaStep, authContext);
      }

      if (mediaResult.rejection?.code === "media-error") {
        mediaFailure = {
          message: mediaResult.rejection.message,
          sessionToken: step.sessionToken,
        };
      }
    }

    if (mediaFailure) {
      this.closeSessionForMediaFailure(mediaFailure.sessionToken, mediaFailure.message);
    }
  }

  private closeSessionForMediaFailure(sessionToken: string, message: string): void {
    for (const socket of this.connections.socketsForSession(sessionToken)) {
      socket.close(CloseCodes.mediaFailure, message.slice(0, 123));
    }
  }

  private applyProjectionStep(step: Extract<OperatorSessionCoordinationStep, { adapter: "projection" }>): void {
    if (step.projection === "admin-dashboard") {
      this.broadcastAdminDashboard();
      return;
    }

    try {
      this.options.onStateChange?.();
    } catch {
      // never crash
    }
  }

  private applyRecordingStep(step: Extract<OperatorSessionCoordinationStep, { adapter: "recording" }>): void {
    try {
      this.options.recordingService?.logTalkEvent(
        step.mode,
        step.userId,
        step.username,
        step.channelIds,
      );
    } catch {
      // never crash
    }
  }

  private applyTimerStep(step: Extract<OperatorSessionCoordinationStep, { adapter: "timer" }>): void {
    const timerMap = this.timers[step.timerType];

    const existing = timerMap.get(step.key);
    if (existing) {
      clearTimeout(existing);
      timerMap.delete(step.key);
    }

    if (step.kind === "cancel") {
      return;
    }

    const timer = setTimeout(() => {
      timerMap.delete(step.key);
      void this.handleInternalLifecycle(step.timerType, step.key).catch((error) => {
        console.error("[Operator session] Failed to apply timer lifecycle:", error);
      });
    }, step.delayMs);

    timerMap.set(step.key, timer);
  }

  private applyTransportStep(
    step: Extract<OperatorSessionCoordinationStep, { adapter: "transport" }>,
    authContext?: { sessionToken: string; socket: WebSocket },
  ): void {
    const targetSockets = this.connections.socketsForSession(step.sessionToken, authContext);

    if (step.kind === "disconnect") {
      for (const socket of targetSockets) {
        const target = this.connections.get(socket);

        if (target?.sessionToken) {
          target.detachReason = "revoked";
        }

        socket.close(step.code, step.reason);
      }
      return;
    }

    for (const socket of targetSockets) {
      this.sendMessage(socket, step.message);
    }
  }

  private broadcastAdminDashboard(): void {
    const message: ServerSignalingMessage = {
      type: "admin:dashboard",
      payload: buildAdminDashboardSnapshot(this.options.database, this.coordination.readProjectionSnapshot()),
    };

    for (const connection of this.connections.authenticated()) {
      const role = this.coordination.readSessionSummary(connection.sessionToken)?.role;

      if (role !== "admin" && role !== "operator") {
        continue;
      }

      this.sendMessage(connection.socket, message);
    }
  }

  private clearAllTimers(): void {
    for (const timerMap of Object.values(this.timers)) {
      for (const timer of timerMap.values()) {
        clearTimeout(timer);
      }

      timerMap.clear();
    }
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
      await this.enqueueOutcome(() => this.coordination.lifecycle({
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

  private async handleInternalLifecycle(timerType: "direct-call-timeout" | "signal-expire", key: string): Promise<void> {
    const change: OperatorSessionLifecycleChange = timerType === "direct-call-timeout"
      ? { callId: key, type: "direct-call.timeout" }
      : { signalId: key, type: "signal.expire" };

    await this.enqueueOutcome(() => this.coordination.lifecycle({
      at: Date.now(),
      change,
    }));
  }

  private async handleMediaRequest(
    sessionToken: string,
    parsed: MediaRequestMessage,
  ): Promise<void> {
    await this.applyOutcomeSteps(await this.mediaRouting.handleRequest(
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
      console.log(`[DIAG realtime] recv ${parsed.type}`);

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
      await this.enqueueOutcome(() => this.coordination.command({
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

    await this.enqueueOutcome(() => this.chat.command({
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

    await this.enqueueOutcome(() => {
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
      this.sendMessage(socket, {
        type: "tally:update",
        payload: { sources: tallySources },
      });
    }

    const recordingActiveIds = this.getActiveRecordingChannelIds();
    if (recordingActiveIds.length > 0) {
      this.sendMessage(socket, {
        type: "recording:state",
        payload: { activeChannelIds: recordingActiveIds },
      });
    }

    const projection = this.coordination.readProjectionSnapshot();
    if (projection.allPage) {
      this.sendMessage(socket, {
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
      this.sendMessage(socket, step.message);
    }
  }

  private sendMessage(socket: WebSocket, message: ServerSignalingMessage): void {
    console.log(`[DIAG realtime] send ${message.type} readyState=${socket.readyState}${message.type === "signal:error" ? ` payload=${JSON.stringify(message.payload)}` : ""}`);
    if (socket.readyState !== WebSocket.OPEN) {
      return;
    }

    socket.send(JSON.stringify(message));
  }

  private sendSignalError(target: WebSocket, code: RejectionCode, message: string, requestId?: string): void {
    this.sendMessage(target, buildSignalError(code, message, requestId));
  }

  private broadcast(message: ServerSignalingMessage): void {
    for (const connection of this.connections.authenticated()) {
      this.sendMessage(connection.socket, message);
    }
  }
}
