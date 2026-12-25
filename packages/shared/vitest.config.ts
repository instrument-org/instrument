import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    clearMocks: true,
    // Shared machine: see apps/studio/vitest.config.ts.
    maxWorkers: process.env.CI ? undefined : "25%",
    globalSetup: [
      "../../scripts/test-turn.ts",
      "../../scripts/test-temp-folder.ts",
    ],
    exclude: ["node_modules"],
  },
});
