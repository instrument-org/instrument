import { type BrowserService } from "@instrument-org/workspace/workspace-host-protocol";

import { withHostClocksCompared } from "@/electron-main/browser-view/compare-page-clocks";
import { getBrowserViewManager } from "@/electron-main/browser-view/manager";

/**
 * The in-app browser's views, which the agent's pages and CDP commands
 * reach, as one run's link reaches them: what the link left on a page goes
 * once `closed` aborts (`browserOverLink`).
 */
export function browserService(closed: AbortSignal): BrowserService {
  return withHostClocksCompared(
    getBrowserViewManager().browserOverLink(closed),
  );
}
