// A Vitest global setup that holds one of the test turns every checkout on
// this computer shares while a run's tests go, so runs that many sessions
// start together wait for each other instead of running out of memory. It is
// in each package's vitest.config.ts, so it applies however a run starts.
//
// A run of LARGE_RUN test files or more first waits for a landing that is
// checking, which every other landing is queued behind, for
// TEST_LANDING_WAIT_SECONDS at most.
//
// It first refuses a run whose `-u` took a test file as its value, which would
// run and update every test: Vitest reads the word after `-u` as the kind of
// update.
//
// These wait for neither: a run of one test file, watch mode, and any run with
// CI set, which covers landings and the end-of-turn checks, bounded by slots of
// their own.
//
// A turn also takes one of the places tests, type checks and builds share
// (check-slot.mjs in @instrument-org/agent-hooks). With no check-slot.mjs
// installed, or no turn after TEST_TURN_WAIT_SECONDS, the tests run without
// one.
import type { TestProject } from "vitest/node";

import { holdSlot } from "./check-slot.ts";
import { checkSlotsDir, waitForLanding } from "./wait-for-landing.ts";

const TURNS = 3;
// Most of the runs ahead end well within this; past it, one is likely stuck.
const WAIT_SECONDS = process.env.TEST_TURN_WAIT_SECONDS ?? "300";
const LARGE_RUN = 100;
const LANDING_WAIT_SECONDS = Number(
  process.env.TEST_LANDING_WAIT_SECONDS ?? 300,
);
/** Set once this run has waited its turn, for its other projects and any run inside it. */
const HELD = "TEST_TURN_HELD";

const UPDATE_KINDS = new Set<unknown>(["all", "new", "none"]);

/** Why a run with this `update` option is refused, or undefined. */
export function updateRefusal(update: unknown): string | undefined {
  if (typeof update !== "string" || UPDATE_KINDS.has(update)) {
    return undefined;
  }
  return `Vitest took "${update}" as the value of -u, so this would run and update every test. Put -u after the files: vitest run ${update} -u`;
}

export default async function takeTestTurn({ vitest }: TestProject) {
  const refusal = updateRefusal(vitest.config.update);
  if (refusal) {
    const error = new Error(refusal);
    // Vitest prints a stack after the message, which `| tail` would then cut.
    error.stack = "";
    throw error;
  }
  if (
    process.env.CI ||
    process.env[HELD] ||
    vitest.config.watch ||
    vitest.state.getPaths().length <= 1
  ) {
    return;
  }
  process.env[HELD] = "1";
  if (vitest.state.getPaths().length >= LARGE_RUN) {
    await waitForLanding(checkSlotsDir(), {
      maxWaitMs: LANDING_WAIT_SECONDS * 1000,
    });
  }
  const release = await holdSlot("tests", TURNS, WAIT_SECONDS);
  // What the tests start is counted with them.
  process.env.CHECK_SLOT_COUNTED = "1";
  return release;
}
