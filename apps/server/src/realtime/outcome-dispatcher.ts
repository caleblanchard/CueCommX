import type { ServerSignalingMessage } from "@cuecommx/protocol";

import { sendWebSocketMessage, sendWebSocketClose, type ConnectionRegistry, type DeliveryFallback } from "./connections.js";
import { buildAdminDashboardSnapshot } from "./projections.js";
import type {
  OperatorSessionCoordinationResult,
  OperatorSessionCoordinationStep,
  OperatorSessionLifecycleChange,
  OperatorSessionMediaRoutingContext,
  OperatorSessionProjectionSnapshot,
  OperatorSessionSummary,
  OutcomeAdapters,
  TimerType,
} from "./types.js";

export interface OutcomeCoordination {
  lifecycle(input: { at: number; change: OperatorSessionLifecycleChange }): OperatorSessionCoordinationResult;
  readMediaRoutingContext(sessionToken: string): OperatorSessionMediaRoutingContext | undefined;
  readProjectionSnapshot(): OperatorSessionProjectionSnapshot;
  readSessionSummary(sessionToken: string): OperatorSessionSummary | undefined;
}

export interface OutcomeMediaRouting {
  applyCoordinationStep(
    step: Extract<OperatorSessionCoordinationStep, { adapter: "media-routing" }>,
    readSession: (sessionToken: string) => OperatorSessionMediaRoutingContext | undefined,
  ): Promise<OperatorSessionCoordinationResult>;
}

export interface OperatorSessionOutcomeDispatcherOptions extends OutcomeAdapters {
  readonly connections: ConnectionRegistry;
  readonly coordination: OutcomeCoordination;
  readonly mediaRouting: OutcomeMediaRouting;
}

type ImmediateStep = Exclude<OperatorSessionCoordinationStep, { adapter: "media-routing" }>;
type OutcomeFactory = () =>
  | OperatorSessionCoordinationResult
  | undefined
  | Promise<OperatorSessionCoordinationResult | undefined>;

export class OperatorSessionOutcomeDispatcher {
  private outcomeQueue: Promise<void> = Promise.resolve();

  private readonly timers: Record<TimerType, Map<string, ReturnType<typeof setTimeout>>> = {
    "direct-call-timeout": new Map(),
    "signal-expire": new Map(),
  };

  constructor(private readonly options: OperatorSessionOutcomeDispatcherOptions) {}

  apply(factory: OutcomeFactory, fallback?: DeliveryFallback): Promise<void> {
    const operation = this.outcomeQueue.then(async () => {
      const result = await factory();
      if (result) {
        await this.applySteps(result.steps, fallback);
      }
    });

    this.outcomeQueue = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }

  clearTimers(): void {
    for (const timerMap of Object.values(this.timers)) {
      for (const timer of timerMap.values()) {
        clearTimeout(timer);
      }

      timerMap.clear();
    }
  }

  drain(): Promise<void> {
    return this.outcomeQueue;
  }

  private async applySteps(
    steps: readonly OperatorSessionCoordinationStep[],
    fallback?: DeliveryFallback,
  ): Promise<void> {
    for (const step of steps) {
      try {
        if (step.adapter === "media-routing") {
          const mediaResult = await this.options.mediaRouting.applyCoordinationStep(
            step,
            (sessionToken) => this.options.coordination.readMediaRoutingContext(sessionToken),
          );
          await this.applySteps(mediaResult.steps);
          continue;
        }

        this.applyStep(step, fallback);
      } catch (error) {
        this.containError(`apply ${step.adapter}${("kind" in step ? `:${step.kind}` : "")} step`, error);
      }
    }
  }

  private applyStep(step: ImmediateStep, fallback?: DeliveryFallback): void {
    switch (step.adapter) {
      case "transport": {
        const targetSockets = this.options.connections.socketsForSession(step.sessionToken, fallback);
        if (step.kind === "disconnect") {
          for (const socket of targetSockets) {
            if (step.detachReason) {
              this.options.connections.setDetachReason(socket, step.detachReason);
            }
            sendWebSocketClose(socket, step.code, step.reason);
          }
          return;
        }

        for (const socket of targetSockets) {
          sendWebSocketMessage(socket, step.message);
        }
        return;
      }
      case "audit":
        this.options.database.logEvent({
          channel_id: step.channelId,
          details: step.details,
          event_type: step.eventType,
          user_id: step.userId,
          username: step.username,
        });
        return;
      case "osc":
        this.notifyOsc(step);
        return;
      case "projection":
        if (step.projection === "admin-dashboard") {
          this.broadcastAdminDashboard();
        } else {
          this.options.onStateChange?.();
        }
        return;
      case "recording":
        this.options.recordingService?.logTalkEvent(
          step.mode,
          step.userId,
          step.username,
          step.channelIds,
        );
        return;
      case "timer":
        this.scheduleTimer(step);
        return;
    }
  }

  private notifyOsc(step: Extract<ImmediateStep, { adapter: "osc" }>): void {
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
  }

  private scheduleTimer(step: Extract<ImmediateStep, { adapter: "timer" }>): void {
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
      void this.applyTimerLifecycle(step.timerType, step.key);
    }, step.delayMs);

    timerMap.set(step.key, timer);
  }

  private applyTimerLifecycle(timerType: TimerType, key: string): Promise<void> {
    const change: OperatorSessionLifecycleChange = timerType === "direct-call-timeout"
      ? { callId: key, type: "direct-call.timeout" }
      : { signalId: key, type: "signal.expire" };

    return this.apply(() => this.options.coordination.lifecycle({
      at: Date.now(),
      change,
    }));
  }

  private broadcastAdminDashboard(): void {
    const message: ServerSignalingMessage = {
      type: "admin:dashboard",
      payload: buildAdminDashboardSnapshot(
        this.options.database,
        this.options.coordination.readProjectionSnapshot(),
      ),
    };

    for (const connection of this.options.connections.authenticated()) {
      const role = this.options.coordination.readSessionSummary(connection.sessionToken)?.role;
      if (role === "admin" || role === "operator") {
        sendWebSocketMessage(connection.socket, message);
      }
    }
  }

  private containError(action: string, error: unknown): void {
    console.error(`[Operator session] Failed to ${action}:`, error);
  }
}
