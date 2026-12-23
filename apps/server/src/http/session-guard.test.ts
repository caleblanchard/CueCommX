import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { UserRole } from "@cuecommx/protocol";

import { SessionAuthority } from "../auth/session-authority.js";
import { createSessionGuard, sessionOf } from "./session-guard.js";
import { createSessionFixture } from "../test-support/session-fixture.js";

describe("createSessionGuard", () => {
  let fixture: ReturnType<typeof createSessionFixture>;
  let authority: SessionAuthority;

  beforeEach(() => {
    fixture = createSessionFixture();
    authority = new SessionAuthority(fixture.database, fixture.sessionStore);
  });

  afterEach(() => {
    fixture.dispose();
  });

  async function guardedRequest(authorization: string | undefined, minimumRole?: Exclude<UserRole, "user">) {
    const app = Fastify();
    const guard = createSessionGuard(app, authority);
    app.get("/probe", { preHandler: guard(minimumRole) }, async (request) => sessionOf(request));

    const response = await app.inject({
      method: "GET",
      url: "/probe",
      ...(authorization === undefined ? {} : { headers: { authorization } }),
    });
    await app.close();

    return response;
  }

  it("requires a bearer header", async () => {
    for (const authorization of [undefined, "Basic abc", "Bearer"]) {
      const response = await guardedRequest(authorization);
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual(
        expect.objectContaining({ success: false, error: "Bearer session token is required." }),
      );
    }
  });

  it("denies an invalid token with the authority's reason", async () => {
    const response = await guardedRequest("Bearer sess-missing");
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual(
      expect.objectContaining({ success: false, error: "Session token is invalid or expired." }),
    );
  });

  it("denies a session whose user was deleted", async () => {
    const token = fixture.tokenFor(fixture.operatorId);
    fixture.database.deleteUser(fixture.operatorId);
    const response = await guardedRequest(`Bearer ${token}`);
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual(
      expect.objectContaining({ success: false, error: "Session user was not found." }),
    );
  });

  it("denies a role below the policy minimum", async () => {
    const response = await guardedRequest(`Bearer ${fixture.tokenFor(fixture.userId)}`, "admin");
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual(expect.objectContaining({ success: false, error: "Admin access is required." }));
  });

  it("decorates the request with the session context on success", async () => {
    const token = fixture.tokenFor(fixture.adminId);
    const response = await guardedRequest(`Bearer ${token}`, "admin");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      sessionToken: token,
      user: expect.objectContaining({ id: fixture.adminId, role: "admin" }),
    });
  });
});
