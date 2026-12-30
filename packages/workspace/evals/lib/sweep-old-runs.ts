import { APP_NAME_SLUG } from "@instrument-org/shared";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { systemTmpdir } from "./eval-tmpdir";
import { freshRuntimeDir } from "./workspace-cleanup";

/**
 * Fixtures and scratch a run or case leaves in the temp folders, by name
 * prefix, which nothing reads after a day.
 */
const SCRATCH_PREFIXES = [
  `${APP_NAME_SLUG}-eval-folders-`,
  "activity-grouping-",
  "eval-npm-project-",
  "git-over-mounts-",
  "perm-drive-",
  "perm-evals-",
  "shelf-catalog-",
  "text-tools-evals-",
];

/**
 * A run's workspace and home, which hold what its agents did: kept a month
 * for rescoring with `report` and reading what was made, with the runtime of
 * a `--fresh-runtime` run that never removed its own (one that crashed, or
 * ran with `--keep-workspace`) stripped after a day. The runtime every other
 * run shares (`sharedRuntimeDir`) matches neither prefix and is never swept.
 */
const WORKSPACE_PREFIX = `${APP_NAME_SLUG}-evals-`;
const HOME_PREFIX = `${APP_NAME_SLUG}-eval-home-`;

const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_RUNS_MS = 30 * DAY_MS;

/**
 * Sweeps both temp folders a run uses: the one `INSTRUMENT_EVAL_TMPDIR`
 * names, holding workspaces, and the system's, holding homes and stand-in
 * drives. The same folder when this computer names none.
 */
export function sweepOldRuns() {
  for (const tmp of new Set([os.tmpdir(), systemTmpdir()])) {
    sweep(tmp);
  }
}

function sweep(tmp: string) {
  const now = Date.now();
  for (const name of fs.readdirSync(tmp)) {
    const dir = path.join(tmp, name);
    try {
      const age = now - fs.statSync(dir).mtimeMs;
      if (SCRATCH_PREFIXES.some((prefix) => name.startsWith(prefix))) {
        if (age > DAY_MS) {
          fs.rmSync(dir, { force: true, recursive: true });
        }
      } else if (
        name.startsWith(WORKSPACE_PREFIX) ||
        name.startsWith(HOME_PREFIX)
      ) {
        if (age > KEEP_RUNS_MS) {
          fs.rmSync(dir, { force: true, recursive: true });
        } else if (age > DAY_MS && name.startsWith(WORKSPACE_PREFIX)) {
          fs.rmSync(freshRuntimeDir(dir), {
            force: true,
            recursive: true,
          });
        }
      }
    } catch {
      // Another run removing the same folder, or one still being written.
    }
  }
}
