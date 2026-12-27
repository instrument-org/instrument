import { defineConfig } from "vitest/config";

export default defineConfig({
  // A cache in a `node_modules` of this folder's own, where Vite puts it, has
  // pnpm refuse to run anything here, since the folder is not a package.
  cacheDir: "../node_modules/.vite/scripts",
  test: {
    dir: import.meta.dirname,
    // Vitest finds a relative path from where it runs, the repo root.
    globalSetup: [
      `${import.meta.dirname}/test-turn.ts`,
      `${import.meta.dirname}/test-temp-folder.ts`,
    ],
    // Shared machine: see apps/studio/vitest.config.ts.
    maxWorkers: process.env.CI ? undefined : "25%",
    name: "scripts",
  },
});
