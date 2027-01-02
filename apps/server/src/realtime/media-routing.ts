import type {
  MediaRequestMessage,
  RealtimeMediaService,
  TargetedServerMessage,
} from "../media/service.js";

import { CloseCodes } from "./close-codes.js";
import { rejectOperatorSession, UNAUTHENTICATED_MESSAGE } from "./rejection.js";
import type {
  OperatorSessionCoordinationResult,
  OperatorSessionCoordinationStep,
  OperatorSessionMediaRoutingContext,
  TransportSendStep,
} from "./types.js";

type MediaRoutingCoordinationStep = Extract<OperatorSessionCoordinationStep, { adapter: "media-routing" }>;

const MEDIA_FAILURE_CLOSE = { code: CloseCodes.mediaFailure } as const;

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
      return rejectOperatorSession({
        code: "media-error",
        close: MEDIA_FAILURE_CLOSE,
        message: mediaError instanceof Error ? mediaError.message : "Media routing failed.",
        sessionToken: step.sessionToken,
      });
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
      return rejectOperatorSession({
        code: "unauthorized",
        message: UNAUTHENTICATED_MESSAGE,
        sessionToken: input.sessionToken,
      });
    }

    if (!this.mediaService) {
      return this.noop();
    }

    try {
      return this.accept(await this.mediaService.handleRequest(session, input.message));
    } catch (mediaError) {
      return rejectOperatorSession({
        code: "media-error",
        close: MEDIA_FAILURE_CLOSE,
        message: mediaError instanceof Error ? mediaError.message : "Media request failed.",
        requestId: input.message.payload.requestId,
        sessionToken: input.sessionToken,
      });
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
}
