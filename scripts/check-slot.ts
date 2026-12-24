import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

/** The check-slot.mjs of this checkout's agent-hooks, or of the primary
 * checkout's for a worktree that has not installed since; undefined with
 * neither. */
export function findCheckSlot() {
  const commonDir = execFileSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { cwd: import.meta.dirname, encoding: "utf8" },
  ).trim();
  return [path.dirname(import.meta.dirname), path.dirname(commonDir)]
    .map((root) =>
      path.join(
        root,
        "node_modules/@instrument-org/agent-hooks/check-slot.mjs",
      ),
    )
    .find((file) => existsSync(file));
}
