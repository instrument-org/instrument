// A Vitest global setup that holds one of the test turns every checkout on
// this computer shares while a run's tests go, so runs that many sessions
// start together wait for each other instead of running out of memory. It is
// in each package's vitest.config.ts, so it applies however a run starts.
//
// These take no turn: a run of one test file, watch mode, and any run with CI
// set, which covers landings and the end-of-turn checks, bounded by slots of
// their own.
//
// The turn is held by a check-slot.mjs (@instrument-org/agent-hooks) that ends
// when this process does, however it ends, since its stdin closes then. With no
// check-slot.mjs installed, or no turn after TEST_TURN_WAIT_SECONDS, the tests
// run without one.
import { spawn } from "node:child_process";
import type { TestProject } from "vitest/node";

import { findCheckSlot } from "./check-slot.ts";

const TURNS = 3;
// Most of the runs ahead end well within this; past it, one is likely stuck.
const WAIT_SECONDS = process.env.TEST_TURN_WAIT_SECONDS ?? "300";
/** Set once this run has a turn, for its other projects and any run inside it. */
const HELD = "TEST_TURN_HELD";

export default async function takeTestTurn({ vitest }: TestProject) {
  if (
    process.env.CI ||
    process.env[HELD] ||
    vitest.config.watch ||
    vitest.state.getPaths().length <= 1
  ) {
    return;
  }
  const checkSlot = findCheckSlot();
  if (!checkSlot) {
    return;
  }
  process.env[HELD] = "1";
  const holder = spawn(
    process.execPath,
    [
      checkSlot,
      "tests",
      String(TURNS),
      process.execPath,
      "-e",
      "console.log('held'); process.stdin.resume()",
    ],
    {
      env: { ...process.env, CHECK_SLOT_WAIT_SECONDS: WAIT_SECONDS },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  await new Promise<void>((resolve) => {
    holder.stdout.once("data", () => {
      resolve();
    });
    holder.once("error", () => {
      resolve();
    });
    holder.once("exit", () => {
      resolve();
    });
  });
  return () => {
    holder.stdin.end();
  };
}
