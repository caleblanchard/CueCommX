import type { UserInfo } from "@cuecommx/protocol";

import { DatabaseService } from "../db/database.js";
import { SessionStore } from "./session-store.js";

export type SessionRejection = "invalid-token" | "missing-user";

export type SessionResolution =
  | { ok: true; user: UserInfo }
  | { ok: false; reason: SessionRejection; message: string };

export interface SessionResolver {
  resolve(sessionToken: string): SessionResolution;
}

const REJECTION_MESSAGE: Record<SessionRejection, string> = {
  "invalid-token": "Session token is invalid or expired.",
  "missing-user": "Session user was not found.",
};

export class SessionAuthority implements SessionResolver {
  constructor(
    private readonly database: DatabaseService,
    private readonly sessionStore: SessionStore,
  ) {}

  resolve(sessionToken: string): SessionResolution {
    const session = this.sessionStore.get(sessionToken);

    if (!session) {
      return { ok: false, reason: "invalid-token", message: REJECTION_MESSAGE["invalid-token"] };
    }

    const user = this.database.getUser(session.userId);

    if (!user) {
      return { ok: false, reason: "missing-user", message: REJECTION_MESSAGE["missing-user"] };
    }

    return { ok: true, user };
  }
}
