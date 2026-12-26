import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // CI runners can stall well past Vitest's 5s default during websocket/app startup.
    testTimeout: 20_000,
    coverage: {
      exclude: [
        "dist/**",
        "**/*.d.ts",
        "test/**",
        "vitest.config.ts",
        "src/index.ts",
        "src/media/service.ts",
      ],
      provider: "v8",
      thresholds: {
        branches: 70,
        functions: 85,
        lines: 83,
        statements: 83,
      },
    },
  },
});
