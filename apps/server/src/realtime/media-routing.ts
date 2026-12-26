import type {
  MediaRequestMessage,
  RealtimeMediaService,
  TargetedServerMessage,
} from "../media/service.js";

import type {
  OperatorSessionCoordinationResult,
  OperatorSessionCoordinationStep,
  OperatorSessionMediaRoutingContext,
  RejectionCode,
  TransportSendStep,
} from "./types.js";
import { CloseCodes } from "./close-codes.js";
import { buildSignalError } from "./signal-error.js";

type MediaRoutingCoordinationStep = Extract<OperatorSessionCoordinationStep, { adapter: "media-routing" }>;

export interface MediaRoutingModuleOptions {
  mediaService?: RealtimeMediaService;
}

export class MediaRoutingModule {
  private readonly mediaService?: RealtimeMediaService;

  constructor(options: MediaRoutingModuleOptions) {
    this.mediaService = options.mediaService;
  }

  async applyCoordinationStep(
    step: MediaRoutingCoordinationStep,
    readSession: (sessionToken: string) => OperatorSessionMediaRoutingContext | undefined,
  ): Promise<OperatorSessionCoordinationResult> {
    if (!this.mediaService) {
      return this.noop();
    }

    try {
      if (step.kind === "unregister") {
        return this.accept(await this.mediaService.unregisterSession(step.sessionToken));
      }

      const session = readSession(step.sessionToken);

      if (!session) {
        return this.noop();
      }

      if (step.kind === "register") {
        return this.accept(await this.mediaService.registerSession(session));
      }

      return this.accept(
        await (step.reason === "refresh"
          ? this.mediaService.refreshSession(session)
          : this.mediaService.updateOperatorState(session)),
      );
    } catch (mediaError) {
      return this.reject(
        "media-error",
        mediaError instanceof Error ? mediaError.message : "Media routing failed.",
        step.sessionToken,
      );
    }
  }

  async handleRequest(
    input: {
      message: MediaRequestMessage;
      sessionToken: string;
    },
    readSession: (sessionToken: string) => OperatorSessionMediaRoutingContext | undefined,
  ): Promise<OperatorSessionCoordinationResult> {
    const session = readSession(input.sessionToken);

    if (!session) {
      return this.reject("unauthorized", "Authenticate the realtime session first.", input.sessionToken);
    }

    if (!this.mediaService) {
      return this.noop();
    }

    try {
      return this.accept(await this.mediaService.handleRequest(session, input.message));
    } catch (mediaError) {
      const requestId = input.message.payload.requestId;

      return this.reject(
        "media-error",
        mediaError instanceof Error ? mediaError.message : "Media request failed.",
        input.sessionToken,
        requestId,
      );
    }
  }

  private accept(messages: readonly TargetedServerMessage[]): OperatorSessionCoordinationResult {
    return {
      decision: "accepted",
      steps: messages.map((entry): TransportSendStep => ({
        adapter: "transport",
        kind: "send",
        message: entry.message,
        sessionToken: entry.sessionToken,
      })),
    };
  }

  private noop(): OperatorSessionCoordinationResult {
    return {
      decision: "noop",
      steps: [],
    };
  }

  private reject(
    code: RejectionCode,
    message: string,
    sessionToken: string,
    requestId?: string,
  ): OperatorSessionCoordinationResult {
    const steps: OperatorSessionCoordinationStep[] = [{
      adapter: "transport",
      kind: "send",
      sessionToken,
      message: buildSignalError(code, message, requestId),
    }];

    if (code === "media-error") {
      steps.push({
        adapter: "transport",
        kind: "disconnect",
        sessionToken,
        code: CloseCodes.mediaFailure,
        reason: message,
      });
    }

    return {
      decision: "rejected",
      rejection: { code, message },
      steps,
    };
  }
}
