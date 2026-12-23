import { AuthFailureResponseSchema, PROTOCOL_VERSION } from "@cuecommx/protocol";

export function createFailureResponse(error: string) {
  return AuthFailureResponseSchema.parse({
    success: false,
    protocolVersion: PROTOCOL_VERSION,
    error,
  });
}
