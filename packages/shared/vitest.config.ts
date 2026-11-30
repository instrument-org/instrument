import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    clearMocks: true,
    // Shared machine: see apps/studio/vitest.config.ts.
    maxWorkers: process.env.CI ? undefined : "25%",
    exclude: ["node_modules"],
  },
});
