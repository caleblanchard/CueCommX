import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SessionAuthority } from "./session-authority.js";
import { createSessionFixture } from "../test-support/session-fixture.js";

describe("SessionAuthority", () => {
  let fixture: ReturnType<typeof createSessionFixture>;
  let authority: SessionAuthority;

  beforeEach(() => {
    fixture = createSessionFixture();
    authority = new SessionAuthority(fixture.database, fixture.sessionStore);
  });

  afterEach(() => {
    fixture.dispose();
  });

  it("resolves a valid token with its user", () => {
    expect(authority.resolve(fixture.tokenFor(fixture.operatorId))).toEqual({
      ok: true,
      user: expect.objectContaining({ id: fixture.operatorId, role: "operator" }),
    });
  });

  it("rejects unknown and expired tokens", () => {
    expect(authority.resolve("sess-missing")).toEqual({
      ok: false,
      reason: "invalid-token",
      message: "Session token is invalid or expired.",
    });
  });

  it("rejects a session whose user was deleted", () => {
    const token = fixture.tokenFor(fixture.operatorId);
    fixture.database.deleteUser(fixture.operatorId);
    expect(authority.resolve(token)).toEqual({
      ok: false,
      reason: "missing-user",
      message: "Session user was not found.",
    });
  });
});
