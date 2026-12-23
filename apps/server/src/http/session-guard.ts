import type { FastifyInstance, FastifyRequest, preHandlerHookHandler, RawServerBase } from "fastify";

import type { UserInfo, UserRole } from "@cuecommx/protocol";

import type { SessionResolver } from "../auth/session-authority.js";
import { createFailureResponse } from "./responses.js";

export interface SessionContext {
  sessionToken: string;
  user: UserInfo;
}

const ROLE_RANK: Record<UserRole, number> = { user: 0, operator: 1, admin: 2 };
const ROLE_DENIAL: Record<Exclude<UserRole, "user">, string> = {
  operator: "Operator or admin access is required.",
  admin: "Admin access is required.",
};

export function bearerToken(authorization: string | undefined): string | undefined {
  if (typeof authorization !== "string") {
    return undefined;
  }

  const [scheme, token] = authorization.split(" ");

  return scheme === "Bearer" && token ? token : undefined;
}

export function createSessionGuard<Server extends RawServerBase>(
  app: FastifyInstance<Server>,
  resolver: SessionResolver,
): (minimumRole?: Exclude<UserRole, "user">) => preHandlerHookHandler {
  app.decorateRequest("sessionContext", null);

  return (minimumRole) => async (request, reply) => {
    const token = bearerToken(request.headers.authorization);

    if (!token) {
      await reply.code(401).send(createFailureResponse("Bearer session token is required."));
      return;
    }

    const result = resolver.resolve(token);

    if (!result.ok) {
      await reply.code(401).send(createFailureResponse(result.message));
      return;
    }

    if (minimumRole && ROLE_RANK[result.user.role] < ROLE_RANK[minimumRole]) {
      await reply.code(403).send(createFailureResponse(ROLE_DENIAL[minimumRole]));
      return;
    }

    request.sessionContext = { sessionToken: token, user: result.user };
  };
}

export function sessionOf(request: FastifyRequest): SessionContext {
  if (!request.sessionContext) {
    throw new Error("Session guard did not run for this route.");
  }

  return request.sessionContext;
}

declare module "fastify" {
  interface FastifyRequest {
    sessionContext: SessionContext | null;
  }
}
