import { rejectOperatorSession } from "./rejection.js";
import type { StepBuilder } from "./steps.js";
import type {
  CoordinationSession,
  FeatureContext,
  IFBState,
  OperatorSessionCoordinationResult,
} from "./types.js";

const DEFAULT_IFB_DUCK_LEVEL = 0.1;

export class IFBFeature {
  private state: IFBState | undefined;

  constructor(private readonly context: FeatureContext) {}

  peerSessionTokenFor(sessionToken: string): string | undefined {
    return this.state?.targetSessionToken === sessionToken ? this.state.directorSessionToken : undefined;
  }

  start(session: CoordinationSession, targetUserId: string): OperatorSessionCoordinationResult {
    if (session.user.role !== "admin" && session.user.role !== "operator") {
      return rejectOperatorSession({
        code: "forbidden",
        message: "Only admins and operators can use IFB.",
        sessionToken: session.sessionToken,
      });
    }

    if (targetUserId === session.user.id) {
      return rejectOperatorSession({
        code: "invalid-message",
        message: "Cannot IFB yourself.",
        sessionToken: session.sessionToken,
      });
    }

    if (this.state) {
      return rejectOperatorSession({
        code: "conflict",
        message: "An IFB session is already active.",
        sessionToken: session.sessionToken,
      });
    }

    const target = this.context.findSessionByUserId(targetUserId);

    if (!target) {
      return rejectOperatorSession({
        code: "invalid-state",
        message: "Target user is not online.",
        sessionToken: session.sessionToken,
      });
    }

    return this.context.accept((steps) => {
      this.state = {
        directorSessionToken: session.sessionToken,
        targetSessionToken: target.sessionToken,
      };

      steps.push({
        adapter: "transport",
        kind: "send",
        sessionToken: target.sessionToken,
        message: {
          type: "ifb:active",
          payload: {
            fromUserId: session.user.id,
            fromUsername: session.user.username,
            duckLevel: DEFAULT_IFB_DUCK_LEVEL,
          },
        },
      });
      this.context.appendMediaRefresh(steps, session.sessionToken, "ifb");
      this.context.appendMediaRefresh(steps, target.sessionToken, "ifb");
      this.context.refreshProjections(steps);
    });
  }

  stop(session: CoordinationSession): OperatorSessionCoordinationResult {
    if (!this.state) {
      return rejectOperatorSession({
        code: "invalid-state",
        message: "No IFB session is active.",
        sessionToken: session.sessionToken,
      });
    }

    if (this.state.directorSessionToken !== session.sessionToken && session.user.role !== "admin") {
      return rejectOperatorSession({
        code: "forbidden",
        message: "Only the IFB director or an admin can stop IFB.",
        sessionToken: session.sessionToken,
      });
    }

    return this.context.accept((steps) => {
      this.end(steps);
    });
  }

  endForSession(sessionToken: string, steps: StepBuilder): void {
    if (
      this.state &&
      (this.state.directorSessionToken === sessionToken || this.state.targetSessionToken === sessionToken)
    ) {
      this.end(steps);
    }
  }

  private end(steps: StepBuilder): void {
    if (!this.state) {
      return;
    }

    const current = this.state;
    this.state = undefined;

    if (this.context.sessions.has(current.targetSessionToken)) {
      steps.push({
        adapter: "transport",
        kind: "send",
        sessionToken: current.targetSessionToken,
        message: {
          type: "ifb:inactive",
          payload: {},
        },
      });
      this.context.appendMediaRefresh(steps, current.targetSessionToken, "ifb");
    }

    this.context.appendMediaRefresh(steps, current.directorSessionToken, "ifb");
    this.context.refreshProjections(steps);
  }
}
