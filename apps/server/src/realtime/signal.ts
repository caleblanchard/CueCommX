import { rejectOperatorSession } from "./rejection.js";
import type { StepBuilder } from "./steps.js";
import type {
  ActiveSignal,
  CoordinationSession,
  FeatureContext,
  OperatorSessionCoordinationResult,
  OperatorSessionCommand,
} from "./types.js";

export class SignalFeature {
  private readonly activeSignals = new Map<string, ActiveSignal>();

  private sequence = 0;

  constructor(private readonly context: FeatureContext) {}

  acknowledge(signalId: string): OperatorSessionCoordinationResult {
    if (!this.activeSignals.has(signalId)) {
      return this.context.noop();
    }

    return this.context.accept((steps) => {
      this.clear(signalId, steps);
    });
  }

  detachForSession(session: CoordinationSession, steps: StepBuilder): void {
    for (const signal of [...this.activeSignals.values()]) {
      if (signal.targetUserId === session.user.id || signal.fromUserId === session.user.id) {
        this.clear(signal.signalId, steps);
      }
    }
  }

  expire(signalId: string): OperatorSessionCoordinationResult {
    if (!this.activeSignals.has(signalId)) {
      return this.context.noop();
    }

    return this.context.accept((steps) => {
      this.clear(signalId, steps);
    });
  }

  send(
    session: CoordinationSession,
    command: Extract<OperatorSessionCommand, { type: "signal.send" }>,
  ): OperatorSessionCoordinationResult {
    if (!command.targetChannelId && !command.targetUserId) {
      return rejectOperatorSession({
        code: "invalid-message",
        message: "Signal must target a channel or user.",
        sessionToken: session.sessionToken,
      });
    }

    if (command.targetChannelId) {
      const permission = session.user.channelPermissions.find(
        (entry) => entry.channelId === command.targetChannelId,
      );

      if (!permission?.canTalk && session.user.role !== "admin" && session.user.role !== "operator") {
        return rejectOperatorSession({
          code: "forbidden",
          message: "Cannot send signal to that channel.",
          sessionToken: session.sessionToken,
        });
      }
    }

    if (command.targetUserId && session.user.role !== "admin" && session.user.role !== "operator") {
      return rejectOperatorSession({
        code: "forbidden",
        message: "Only admins and operators can signal specific users.",
        sessionToken: session.sessionToken,
      });
    }

    return this.context.accept((steps) => {
      this.sequence += 1;
      const signalId = `sig-${this.sequence}-${Date.now()}`;

      this.activeSignals.set(signalId, {
        fromUserId: session.user.id,
        fromUsername: session.user.username,
        signalId,
        signalType: command.signalType,
        targetChannelId: command.targetChannelId,
        targetUserId: command.targetUserId,
      });

      steps.push({
        adapter: "timer",
        delayMs: 30_000,
        key: signalId,
        kind: "schedule",
        timerType: "signal-expire",
      });

      for (const current of this.context.sessions.values()) {
        if (current.user.id === session.user.id) {
          continue;
        }

        if (command.targetUserId) {
          if (current.user.id !== command.targetUserId) {
            continue;
          }
        } else if (command.targetChannelId) {
          const hasPermission = current.user.channelPermissions.some(
            (permission) => permission.channelId === command.targetChannelId && permission.canListen,
          );

          if (!hasPermission) {
            continue;
          }
        }

        steps.push({
          adapter: "transport",
          kind: "send",
          sessionToken: current.sessionToken,
          message: {
            type: "signal:incoming",
            payload: {
              signalId,
              signalType: command.signalType,
              fromUserId: session.user.id,
              fromUsername: session.user.username,
              targetChannelId: command.targetChannelId,
            },
          },
        });
      }
    });
  }

  private clear(signalId: string, steps: StepBuilder): void {
    const signal = this.activeSignals.get(signalId);

    if (!signal) {
      return;
    }

    this.activeSignals.delete(signalId);
    steps.push({
      adapter: "timer",
      key: signalId,
      kind: "cancel",
      timerType: "signal-expire",
    });

    for (const session of this.context.sessions.values()) {
      steps.push({
        adapter: "transport",
        kind: "send",
        sessionToken: session.sessionToken,
        message: {
          type: "signal:cleared",
          payload: { signalId },
        },
      });
    }
  }
}
