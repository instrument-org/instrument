import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    dir: import.meta.dirname,
    // Vitest finds a relative path from where it runs, the repo root.
    globalSetup: [`${import.meta.dirname}/test-turn.ts`],
    name: "scripts",
  },
});
