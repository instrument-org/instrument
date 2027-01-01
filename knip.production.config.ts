import type { KnipConfig } from "knip";

import knipConfig from "./knip.config.ts";

/**
 * Finds what only tests use in Studio: a function or file whose feature moved
 * on, held up by its own tests, which the default run counts as a user
 * (`pnpm check:unused`). Remove one with its tests, or point the tests at the
 * code the app runs. One that is there for tests (a reset, a seed) says
 * `@testonly` in its comment, and one waiting for code a plan names `@public`.
 *
 * An export its own file uses is passed over: it is exported for its tests,
 * and the app runs it.
 */
export default {
  ...knipConfig,
  ignoreExportsUsedInFile: true,
  tags: ["-testonly"],
} satisfies KnipConfig;
