import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { configDefaults } from "vitest/config";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [tailwindcss(), react()],
  server: {
    proxy: {
      "/api": "http://localhost:3000",
    },
  },
  test: {
    coverage: {
      exclude: [
        "**/dist/**",
        "**/vite.config.mjs",
        "src/main.tsx",
      ],
      provider: "v8",
      thresholds: {
        branches: 67,
        functions: 54,
        lines: 55,
        statements: 55,
      },
    },
    environment: "jsdom",
    exclude: [...configDefaults.exclude, "e2e/**"],
    setupFiles: "./src/test/setup.ts",
  },
});
