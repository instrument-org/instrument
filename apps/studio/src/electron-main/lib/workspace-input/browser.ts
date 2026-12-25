import { type WorkspaceInput } from "@instrument-org/workspace/electron";

import { type BrowserViewManager } from "@/electron-main/browser-view/manager";

/** The in-app browser's views, which the agent's pages and CDP commands reach. */
export function browserInput(
  browserViewManager: BrowserViewManager,
): Pick<WorkspaceInput, "browser"> {
  return { browser: browserViewManager.browser };
}
