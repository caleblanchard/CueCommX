import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./apps/web-client/e2e",
  expect: {
    timeout: 15_000,
  },
  use: {
    baseURL: "http://127.0.0.1:4173",
    headless: true,
  },
  webServer: {
    command: "npm run dev --workspace @cuecommx/web-client -- --host 127.0.0.1 --port 4173",
    port: 4173,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
