import { logger } from "@/electron-main/lib/electron-logger";
import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import {
  copyUnreadable,
  writeJsonAtomic,
} from "@instrument-org/workspace/launch";
import fs from "node:fs";
import path from "node:path";

/**
 * Changes the state file of a workspace that isn't open (`state.json` in its
 * machine folder), which a restart then opens. A file that is there and
 * can't be read is left as it is, since writing it would lose what is in it;
 * a damaged one is kept beside the one written.
 */
export function changeStateIn(
  machineDir: string,
  change: (state: Record<string, unknown>) => Record<string, unknown>,
): void {
  const file = path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.state);
  let state: Record<string, unknown> = {};
  try {
    const parsed = recordIn(fs.readFileSync(file, "utf8"));
    if (parsed) {
      state = { ...parsed };
    } else {
      copyUnreadable(file);
    }
  } catch (error) {
    if (
      !(error instanceof Error && "code" in error && error.code === "ENOENT")
    ) {
      logger.error("Could not read the workspace's state", error);
      return;
    }
    // None yet: a workspace this computer hasn't opened.
  }
  writeJsonAtomic(file, change(state));
}

/** The object a file's JSON holds, or nothing for a file that is damaged. */
function recordIn(text: string): object | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}
