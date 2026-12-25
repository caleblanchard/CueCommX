import { randomBytes } from "node:crypto";
import { resolve } from "node:path";

import { z } from "zod";

const integerFromEnv = (defaultValue: number) =>
  z.preprocess((value) => {
    if (value === undefined || value === "") {
      return defaultValue;
    }

    if (typeof value === "string") {
      return Number.parseInt(value, 10);
    }

    return value;
  }, z.number().int().positive());

const stringFromEnv = (defaultValue: string) =>
  z.preprocess((value) => {
    if (value === undefined || value === null || value === "") {
      return defaultValue;
    }

    return value;
  }, z.string().min(1));

const optionalStringFromEnv = z.preprocess((value) => {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }

  return value;
}, z.string().min(1).optional());

const booleanFromEnv = z.preprocess((value) => {
  if (value === undefined || value === "") {
    return false;
  }
  if (value === "true" || value === "false") {
    return value === "true";
  }
  return value;
}, z.boolean());

const gpioInputActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ptt:start"), channelId: z.string() }),
  z.object({ type: z.literal("ptt:stop"), channelId: z.string() }),
  z.object({ type: z.literal("call:signal"), channelId: z.string() }),
  z.object({ type: z.literal("allpage:start") }),
  z.object({ type: z.literal("allpage:stop") }),
]);

const gpioOutputTriggerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("user:online"), userId: z.string().optional() }),
  z.object({ type: z.literal("channel:active"), channelId: z.string().optional() }),
  z.object({ type: z.literal("allpage:active") }),
]);

const gpioPinConfigSchema = z.object({
  pinId: z.string(),
  label: z.string(),
  direction: z.enum(["input", "output"]),
  /** For inputs: what action to trigger */
  action: gpioInputActionSchema.optional(),
  /** For outputs: what state change drives this output */
  trigger: gpioOutputTriggerSchema.optional(),
});

export type GpioInputAction = z.infer<typeof gpioInputActionSchema>;
export type GpioOutputTrigger = z.infer<typeof gpioOutputTriggerSchema>;
export type GpioPinConfig = z.infer<typeof gpioPinConfigSchema>;

function parseGpioPins(raw: string | undefined): GpioPinConfig[] {
  if (!raw) {
    return [];
  }

  let reason = "invalid JSON";
  try {
    const parsed: unknown = JSON.parse(raw);
    const pins = z.array(gpioPinConfigSchema).safeParse(parsed);
    if (pins.success) {
      return pins.data;
    }
    reason = pins.error.issues
      .map((issue) => `${issue.path.join(".") || "pin"}: ${issue.message}`)
      .join("; ");
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error);
  }

  // Preserve non-fatal hardware configuration: warn with details and use an empty pin list.
  console.warn(`[GPIO] Invalid CUECOMMX_GPIO_CONFIG (${reason}), using empty pin list.`);
  return [];
}

const createEnvironmentSchema = (cwd: string) =>
  z
    .object({
      CUECOMMX_SERVER_NAME: z.string().min(1).default("CueCommX"),
      CUECOMMX_HOST: z.string().min(1).default("0.0.0.0"),
      CUECOMMX_PORT: integerFromEnv(3000),
      CUECOMMX_HTTPS_PORT: integerFromEnv(3443),
      CUECOMMX_TLS_CERT_FILE: optionalStringFromEnv,
      CUECOMMX_TLS_KEY_FILE: optionalStringFromEnv,
      CUECOMMX_RTC_MIN_PORT: integerFromEnv(40000),
      CUECOMMX_RTC_MAX_PORT: integerFromEnv(41000),
      CUECOMMX_ANNOUNCED_IP: optionalStringFromEnv,
      CUECOMMX_PRIMARY_HOST: optionalStringFromEnv,
      CUECOMMX_DATA_DIR: z.string().min(1).default("./data"),
      CUECOMMX_DB_FILE: z.string().min(1).default("cuecommx.db"),
      CUECOMMX_MAX_USERS: integerFromEnv(30),
      CUECOMMX_MAX_CHANNELS: integerFromEnv(16),
      CUECOMMX_LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
      CUECOMMX_OSC_ENABLED: booleanFromEnv,
      CUECOMMX_OSC_LISTEN_PORT: integerFromEnv(8765),
      CUECOMMX_OSC_SEND_HOST: stringFromEnv("127.0.0.1"),
      CUECOMMX_OSC_SEND_PORT: integerFromEnv(9000),
      CUECOMMX_GPIO_ENABLED: booleanFromEnv,
      CUECOMMX_GPIO_PROVIDER: z.enum(["none", "hid"]).default("none"),
      CUECOMMX_GPIO_CONFIG: z.string().optional(),
      CUECOMMX_TALLY_OBS_ENABLED: booleanFromEnv,
      CUECOMMX_TALLY_OBS_URL: stringFromEnv("ws://localhost:4455"),
      CUECOMMX_TALLY_OBS_PASSWORD: z.string().default(""),
      CUECOMMX_TALLY_TSL_ENABLED: booleanFromEnv,
      CUECOMMX_TALLY_TSL_PORT: integerFromEnv(8900),
      CUECOMMX_STREAMDECK_API_KEY: optionalStringFromEnv,
    })
    .transform((env) => {
      const dataDir = resolve(cwd, env.CUECOMMX_DATA_DIR);
      const streamDeckApiKey = env.CUECOMMX_STREAMDECK_API_KEY;
      const tls =
        env.CUECOMMX_TLS_CERT_FILE && env.CUECOMMX_TLS_KEY_FILE
          ? {
              certPath: resolve(cwd, env.CUECOMMX_TLS_CERT_FILE),
              keyPath: resolve(cwd, env.CUECOMMX_TLS_KEY_FILE),
            }
          : undefined;

      return {
        serverName: env.CUECOMMX_SERVER_NAME,
        host: env.CUECOMMX_HOST,
        port: env.CUECOMMX_PORT,
        httpsPort: env.CUECOMMX_HTTPS_PORT,
        ...(tls ? { tls } : {}),
        rtcMinPort: env.CUECOMMX_RTC_MIN_PORT,
        rtcMaxPort: env.CUECOMMX_RTC_MAX_PORT,
        announcedIp: env.CUECOMMX_ANNOUNCED_IP,
        /** Explicit host/domain for the web UI QR code and primary connect URL. */
        ...(env.CUECOMMX_PRIMARY_HOST ? { primaryHost: env.CUECOMMX_PRIMARY_HOST } : {}),
        dataDir,
        dbFile: env.CUECOMMX_DB_FILE,
        dbPath: resolve(dataDir, env.CUECOMMX_DB_FILE),
        maxUsers: env.CUECOMMX_MAX_USERS,
        maxChannels: env.CUECOMMX_MAX_CHANNELS,
        logLevel: env.CUECOMMX_LOG_LEVEL,
        integrations: {
          osc: {
            enabled: env.CUECOMMX_OSC_ENABLED,
            listenPort: env.CUECOMMX_OSC_LISTEN_PORT,
            sendHost: env.CUECOMMX_OSC_SEND_HOST,
            sendPort: env.CUECOMMX_OSC_SEND_PORT,
          },
          gpio: {
            enabled: env.CUECOMMX_GPIO_ENABLED,
            provider: env.CUECOMMX_GPIO_PROVIDER,
            pins: parseGpioPins(env.CUECOMMX_GPIO_CONFIG),
          },
          tally: {
            obsEnabled: env.CUECOMMX_TALLY_OBS_ENABLED,
            obsUrl: env.CUECOMMX_TALLY_OBS_URL,
            obsPassword: env.CUECOMMX_TALLY_OBS_PASSWORD,
            tslEnabled: env.CUECOMMX_TALLY_TSL_ENABLED,
            tslListenPort: env.CUECOMMX_TALLY_TSL_PORT,
          },
          streamDeck: {
            apiKey: streamDeckApiKey ?? randomBytes(16).toString("hex"),
            /** True when the key was auto-generated because CUECOMMX_STREAMDECK_API_KEY was unset. */
            autoGenerated: streamDeckApiKey === undefined,
          },
        },
      };
    });

export type CueCommXConfig = z.infer<ReturnType<typeof createEnvironmentSchema>>;
export type CoreCueCommXConfig = Omit<CueCommXConfig, "integrations">;
export type IntegrationConfig = CueCommXConfig["integrations"];
export type OscConfig = IntegrationConfig["osc"];
export type GpioConfig = IntegrationConfig["gpio"];
export type TallyConfig = IntegrationConfig["tally"];
export type CreateAppConfig = CoreCueCommXConfig & { integrations?: IntegrationConfig };

/** Integration defaults for callers that supply only core configuration. */
export const defaultIntegrationConfig: IntegrationConfig = createEnvironmentSchema(
  process.cwd(),
).parse({}).integrations;

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  options: { cwd?: string } = {},
): CueCommXConfig {
  const config = createEnvironmentSchema(options.cwd ?? process.cwd()).parse(env);

  if (config.rtcMaxPort <= config.rtcMinPort) {
    throw new Error("CUECOMMX_RTC_MAX_PORT must be greater than CUECOMMX_RTC_MIN_PORT.");
  }

  if (
    (env.CUECOMMX_TLS_CERT_FILE && !env.CUECOMMX_TLS_KEY_FILE) ||
    (!env.CUECOMMX_TLS_CERT_FILE && env.CUECOMMX_TLS_KEY_FILE)
  ) {
    throw new Error(
      "CUECOMMX_TLS_CERT_FILE and CUECOMMX_TLS_KEY_FILE must both be set to enable HTTPS.",
    );
  }

  return config;
}
