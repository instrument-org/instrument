import { gettingStartedAfterSetup } from "@/electron-main/getting-started/make-getting-started";
import { finishSetup, isSetupUp } from "@/electron-main/lib/setup-state";
import { finishUpgradeIntro } from "@/electron-main/lib/upgrade-intros";
import { getWorkspaceRun } from "@/electron-main/lib/workspace-run";
import {
  getAppWindow,
  reloadAppWindows,
} from "@/electron-main/windows/app-window";
import { dialog, type MessageBoxOptions } from "electron";

/**
 * Whether setup can be skipped: it is up, over a workspace. Before the folder
 * step places one there is no app behind setup to go to.
 */
export function canSkipSetup(): boolean {
  return isSetupUp() && getWorkspaceRun().kind !== "unplaced";
}

/**
 * The way out of a setup that is stuck: asks, then finishes setup and loads
 * the window again. The system draws the question and main does the rest, so
 * none of it needs setup's page to work.
 */
export async function askToSkipSetup(): Promise<void> {
  const options = {
    buttons: ["Skip Setup", "Cancel"],
    cancelId: 1,
    defaultId: 1,
    detail:
      "Only skip setup if it’s stuck or isn’t working. You can connect your AI and choose your preferences later in Settings.",
    message: "Skip setup?",
    noLink: true,
    type: "warning",
  } satisfies MessageBoxOptions;
  const window = getAppWindow();
  const { response } = await (window
    ? dialog.showMessageBox(window, options)
    : dialog.showMessageBox(options));
  // Setup can finish, or lose its workspace, while the question is up.
  if (response !== 0 || !canSkipSetup()) {
    return;
  }
  // Its text size step may be what was stuck, so it isn't offered again.
  finishUpgradeIntro("text-size");
  // First, so what waits for setup to finish goes to the page that loads
  // rather than the one going away.
  reloadAppWindows();
  finishSetup();
  gettingStartedAfterSetup();
}
