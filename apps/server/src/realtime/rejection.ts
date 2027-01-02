import type { SignalErrorMessage } from "@cuecommx/protocol";

import type {
  OperatorSessionCoordinationResult,
  OperatorSessionCoordinationStep,
  OperatorSessionDetachReason,
  RejectionCode,
} from "./types.js";

export const UNAUTHENTICATED_MESSAGE = "Authenticate the Operator session first.";

export interface RejectionCloseDirective {
  readonly code: number;
  readonly detachReason?: OperatorSessionDetachReason;
  /** Static close reason; omit to use the rejection message. */
  readonly reason?: string;
}

export interface OperatorSessionRejectionInput {
  readonly close?: RejectionCloseDirective;
  readonly code: RejectionCode;
  readonly message: string;
  readonly requestId?: string;
  readonly sessionToken?: string;
}

export function buildRejectionSignalError(
  code: RejectionCode,
  message: string,
  requestId?: string,
): SignalErrorMessage {
  return {
    type: "signal:error",
    payload: {
      code,
      message,
      ...(requestId ? { requestId } : {}),
    },
  };
}

export function rejectOperatorSession(
  input: OperatorSessionRejectionInput,
): OperatorSessionCoordinationResult {
  const steps: OperatorSessionCoordinationStep[] = [];

  if (input.sessionToken) {
    steps.push({
      adapter: "transport",
      kind: "send",
      sessionToken: input.sessionToken,
      message: buildRejectionSignalError(input.code, input.message, input.requestId),
    });

    if (input.close) {
      steps.push({
        adapter: "transport",
        code: input.close.code,
        ...(input.close.detachReason ? { detachReason: input.close.detachReason } : {}),
        kind: "disconnect",
        reason: input.close.reason ?? input.message,
        sessionToken: input.sessionToken,
      });
    }
  }

  return {
    decision: "rejected",
    rejection: { code: input.code, message: input.message },
    steps,
  };
}
