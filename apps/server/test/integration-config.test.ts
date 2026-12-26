import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { DatabaseService } from "../src/db/database.js";
import { buildTestConfig } from "./support/realtime.js";

describe("Integration configuration in createApp", () => {
  let workingDirectory: string;
  let database: DatabaseService;

  beforeEach(() => {
    workingDirectory = mkdtempSync(join(tmpdir(), "cuecommx-integration-"));
    database = new DatabaseService({
      dbPath: join(workingDirectory, "cuecommx.db"),
    });
  });

  afterEach(() => {
    database.close();
    rmSync(workingDirectory, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  const adminHeaders = async (app: ReturnType<typeof createApp>) => {
    const setup = await app.inject({
      method: "POST",
      url: "/api/auth/setup-admin",
      payload: { username: "Chuck", pin: "1234" },
    });
    return { authorization: `Bearer ${setup.json().sessionToken as string}` };
  };

  it("applies integration defaults for core-only config", async () => {
    const app = createApp({ config: buildTestConfig(workingDirectory), database });
    const headers = await adminHeaders(app);

    const response = await app.inject({ method: "GET", url: "/api/osc/status", headers });

    expect(response.json().config).toEqual({
      enabled: false,
      listenPort: 8765,
      sendHost: "127.0.0.1",
      sendPort: 9000,
    });

    await app.close();
  });

  it("serves status and StreamDeck auth from injected config, not process.env", async () => {
    vi.stubEnv("CUECOMMX_TALLY_OBS_URL", "ws://from-global-env:4455");
    vi.stubEnv("CUECOMMX_STREAMDECK_API_KEY", "global-key");

    const resolved = loadConfig(
      {
        CUECOMMX_OSC_LISTEN_PORT: "9111",
        CUECOMMX_GPIO_PROVIDER: "hid",
        CUECOMMX_TALLY_OBS_URL: "ws://from-config:4455",
        CUECOMMX_TALLY_TSL_PORT: "8911",
        CUECOMMX_STREAMDECK_API_KEY: "injected-key",
      },
      { cwd: workingDirectory },
    );
    const app = createApp({
      config: { ...buildTestConfig(workingDirectory), integrations: resolved.integrations },
      database,
    });
    const headers = await adminHeaders(app);

    const [osc, gpio, tally] = await Promise.all([
      app.inject({ method: "GET", url: "/api/osc/status", headers }),
      app.inject({ method: "GET", url: "/api/gpio/status", headers }),
      app.inject({ method: "GET", url: "/api/tally/status", headers }),
    ]);

    expect(osc.json().config).toMatchObject({ enabled: false, listenPort: 9111 });
    expect(gpio.json().config).toMatchObject({ enabled: false, provider: "hid" });
    expect(tally.json()).toMatchObject({
      sources: [],
      config: {
        obsEnabled: false,
        obsUrl: "ws://from-config:4455",
        tslEnabled: false,
        tslListenPort: 8911,
      },
    });

    expect(
      (await app.inject({
        method: "GET",
        url: "/api/stream-deck/state",
        headers: { "x-api-key": "global-key" },
      })).statusCode,
    ).toBe(401);
    expect(
      (await app.inject({
        method: "GET",
        url: "/api/stream-deck/state",
        headers: { "x-api-key": "injected-key" },
      })).statusCode,
    ).toBe(200);

    await app.close();
  });
});
