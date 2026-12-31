import { configDefaults, defineConfig } from "vitest/config";

import { FailedTestsReporter } from "../../scripts/failed-tests-reporter.ts";
import { writeDirectorySeed } from "../directory/scripts/assemble-directory.ts";
import { GLOBAL_DEFINES } from "./scripts/lib/define-globals.ts";

// The app directory as the directory package's `services/` has it now, so a
// test reads an edit there without an install in between.
writeDirectorySeed();

export default defineConfig({
  define: Object.fromEntries(
    Object.entries(GLOBAL_DEFINES).map(([key, value]) => [
      key,
      JSON.stringify(value),
    ]),
  ),
  test: {
    clearMocks: true,
    // Shared machine: see apps/studio/vitest.config.ts.
    maxWorkers: process.env.CI ? undefined : "25%",
    globalSetup: [
      "../../scripts/test-turn.ts",
      "../../scripts/test-temp-folder.ts",
    ],
    exclude: ["node_modules", "*.local"],
    reporters: [
      ...configDefaults.reporters,
      ...(process.env.CI ? [] : [new FailedTestsReporter()]),
    ],
    // Shells run on the test's own thread, where `vi.mock` reaches them, unless
    // INSTRUMENT_BASH_WORKER=1 asks for every one to run in the bash worker.
    // That setup file is listed only then: a setup file's imports are related
    // to every test file, and the worker client's reach most of the package,
    // so `vitest related` on almost any edit would run the whole suite.
    setupFiles: [
      "./src/test/setup.ts",
      ...(process.env.INSTRUMENT_BASH_WORKER === "1"
        ? ["./src/test/setup-bash-worker.ts"]
        : []),
    ],
    typecheck: {
      enabled: true,
      ignoreSourceErrors: true,
    },
  },
});
