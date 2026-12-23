import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SessionStore } from "../auth/session-store.js";
import { DatabaseService } from "../db/database.js";

export function createSessionFixture() {
  const workingDirectory = mkdtempSync(join(tmpdir(), "cuecommx-session-"));
  const database = new DatabaseService({ dbPath: join(workingDirectory, "cuecommx.db") });
  const sessionStore = new SessionStore();
  const adminId = database.createUser({ username: "admin", role: "admin" });
  const operatorId = database.createUser({ username: "operator", role: "operator" });
  const userId = database.createUser({ username: "viewer", role: "user" });

  return {
    adminId,
    database,
    operatorId,
    sessionStore,
    userId,
    tokenFor(userIdValue: string): string {
      return sessionStore.createSession(userIdValue).token;
    },
    dispose(): void {
      database.close();
      rmSync(workingDirectory, { recursive: true, force: true });
    },
  };
}
