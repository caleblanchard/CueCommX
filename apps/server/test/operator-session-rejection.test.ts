import { describe, expect, it } from "vitest";

import { CloseCodes } from "../src/realtime/close-codes.js";
import { buildRejectionSignalError, rejectOperatorSession } from "../src/realtime/rejection.js";
import type { RejectionCode } from "../src/realtime/types.js";

describe("Operator-session rejection", () => {
  it("emits signal:error and the rejected result for every rejection code", () => {
    const codes: RejectionCode[] = [
      "capacity-reached",
      "conflict",
      "forbidden",
      "invalid-message",
      "invalid-state",
      "media-error",
      "not-found",
      "unauthorized",
    ];

    for (const code of codes) {
      const result = rejectOperatorSession({ code, message: `${code} message`, sessionToken: "sess-1" });

      expect(result).toEqual({
        decision: "rejected",
        rejection: { code, message: `${code} message` },
        steps: [{
          adapter: "transport",
          kind: "send",
          sessionToken: "sess-1",
          message: {
            type: "signal:error",
            payload: { code, message: `${code} message` },
          },
        }],
      });
    }
  });

  it("applies the close directive's code, detach reason, and static reason", () => {
    const result = rejectOperatorSession({
      code: "capacity-reached",
      close: { code: CloseCodes.capacityReached, detachReason: "revoked", reason: "Server at capacity" },
      message: "Detailed rejection message",
      sessionToken: "sess-1",
    });

    expect(result.steps).toEqual([
      {
        adapter: "transport",
        kind: "send",
        sessionToken: "sess-1",
        message: {
          type: "signal:error",
          payload: { code: "capacity-reached", message: "Detailed rejection message" },
        },
      },
      {
        adapter: "transport",
        code: CloseCodes.capacityReached,
        detachReason: "revoked",
        kind: "disconnect",
        reason: "Server at capacity",
        sessionToken: "sess-1",
      },
    ]);
  });

  it("uses the rejection message as the close reason when the directive omits one", () => {
    const result = rejectOperatorSession({
      code: "media-error",
      close: { code: CloseCodes.mediaFailure },
      message: "Router unavailable.",
      requestId: "req-42",
      sessionToken: "sess-1",
    });

    expect(result.steps).toEqual([
      {
        adapter: "transport",
        kind: "send",
        sessionToken: "sess-1",
        message: {
          type: "signal:error",
          payload: { code: "media-error", message: "Router unavailable.", requestId: "req-42" },
        },
      },
      {
        adapter: "transport",
        code: CloseCodes.mediaFailure,
        kind: "disconnect",
        reason: "Router unavailable.",
        sessionToken: "sess-1",
      },
    ]);
  });

  it("returns no transport steps without a session token", () => {
    const result = rejectOperatorSession({
      code: "unauthorized",
      close: { code: CloseCodes.unauthorized, detachReason: "revoked", reason: "Unauthorized" },
      message: "No session.",
    });

    expect(result).toEqual({
      decision: "rejected",
      rejection: { code: "unauthorized", message: "No session." },
      steps: [],
    });
  });

  it("builds signal:error with an optional request id", () => {
    expect(buildRejectionSignalError("invalid-message", "Bad frame")).toEqual({
      type: "signal:error",
      payload: { code: "invalid-message", message: "Bad frame" },
    });
    expect(buildRejectionSignalError("media-error", "Failed", "req-7")).toEqual({
      type: "signal:error",
      payload: { code: "media-error", message: "Failed", requestId: "req-7" },
    });
  });
});
