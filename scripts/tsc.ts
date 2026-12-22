// Runs tsc for a package's check:types, with two checker threads, while
// holding one of the two type check slots every checkout on this computer
// shares (check-slot.mjs in @instrument-org/agent-hooks):
//
//   node ../../scripts/tsc.ts --noEmit
//
// The slots come from this checkout's agent-hooks, or the primary checkout's
// for a worktree that has not installed since. With neither, tsc runs without
// a slot.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const SLOTS = 2;
// A checker holds types of its own, so each one adds memory. Two check these
// packages about as fast as the default four.
const CHECKERS = 2;

const commonDir = execFileSync(
  "git",
  ["rev-parse", "--path-format=absolute", "--git-common-dir"],
  { encoding: "utf8" },
).trim();
const checkSlot = [path.dirname(import.meta.dirname), path.dirname(commonDir)]
  .map((root) =>
    path.join(root, "node_modules/@instrument-org/agent-hooks/check-slot.mjs"),
  )
  .find((file) => existsSync(file));

const tsc = ["tsc", ...process.argv.slice(2), "--checkers", String(CHECKERS)];
const [command = "tsc", ...args] = checkSlot
  ? [process.execPath, checkSlot, "types", String(SLOTS), ...tsc]
  : tsc;
const { error, status } = spawnSync(command, args, {
  // Without the slots, tsc is a .cmd file on Windows.
  shell: !checkSlot && process.platform === "win32",
  stdio: "inherit",
});
if (error) {
  throw error;
}
process.exit(status ?? 1);
