// Runs a build of the app while no other checkout on this computer builds one,
// since one alone can take 8 GB:
//
//   node ../../scripts/build-turn.ts <command> [<arg>...]
//
// It also takes one of the places tests, type checks and builds share
// (check-slot.mjs in @instrument-org/agent-hooks). studio-drive's boot, whose
// dev server builds the app and then stays up, holds the same turn until the
// app is up from that build. CI, and a checkout with no agent-hooks, build straight away.
import { spawnSync } from "node:child_process";

import { BUILDS_AT_ONCE, findCheckSlot } from "./check-slot.ts";

const build = process.argv.slice(2);
const checkSlot = process.env.CI ? undefined : findCheckSlot();
const [command = "", ...args] = checkSlot
  ? [process.execPath, checkSlot, "builds", String(BUILDS_AT_ONCE), ...build]
  : build;
const { error, status } = spawnSync(command, args, { stdio: "inherit" });
if (error) {
  throw error;
}
process.exit(status ?? 1);
