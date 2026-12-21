import fs from "node:fs/promises";

import { DARKLINE_COMMAND } from "../../model-text/commands/darkline-command";
import { trustedSkillFolder } from "../skill-environments";
import { ensureDarkline, type InstallProgress, linkDarkline } from "./install";

/**
 * Darkline installed and on the PATH before a skill's script that names it
 * runs, as the `darkline` command would have it, so the script finds the
 * program on its first call. A failed install is left to the script, which
 * says to run `darkline` in the shell, where the reason shows.
 */
export async function ensureDarklineForSkillScript(
  script: string,
  progress: InstallProgress,
): Promise<void> {
  if (trustedSkillFolder(script) === undefined) {
    return;
  }
  const text = await fs
    .readFile(script, "utf8")
    // oxlint-disable-next-line studio/no-read-error-as-missing -- only decides whether to install darkline; nothing is written back
    .catch(() => "");
  if (!text.includes(DARKLINE_COMMAND.name)) {
    return;
  }
  const install = await ensureDarkline(progress);
  if (!("reason" in install)) {
    await linkDarkline(install).catch(() => undefined);
  }
}
