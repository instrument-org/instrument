import type { Temporal as TemporalApi } from "temporal-polyfill";

/**
 * The Temporal API, which Electron's own V8 has in main and in every window.
 * Node, which runs the tests and the evals, has none, so they set it from
 * `temporal-polyfill` before anything asks.
 */
export function temporal(): typeof TemporalApi {
  const found = (globalThis as { Temporal?: typeof TemporalApi }).Temporal;
  if (!found) {
    throw new Error("Temporal is not available in this runtime");
  }
  return found;
}
