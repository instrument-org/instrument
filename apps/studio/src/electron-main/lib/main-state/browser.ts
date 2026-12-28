import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import {
  onPageSightChange,
  pageSight,
} from "@/electron-main/browser-view/page-clocks";
import { browserStateOf } from "@instrument-org/workspace/workspace-host-main";
import { type BrowserState } from "@instrument-org/workspace/workspace-host-protocol";

import { readOnChange } from "./read-on-change";

/**
 * How often the guests are read again with no change heard: what a guest
 * costs is a reading taken at most this often (`guest-cost.ts`), and an
 * agent's work in a page out of sight is told no sooner.
 */
export const GUESTS_READ_AGAIN_MS = 5000;

/** Main's state of every in-app browser view, as the browser-view manager reads it now. */
function browserNow(): BrowserState {
  const manager = getBrowserViewManager();
  return browserStateOf(
    { browser: { ...manager.browser, pageSight } },
    manager.targetIds(),
  );
}

/**
 * Main's state of the in-app browser views the browser-view manager keeps,
 * as the host reads it: read again as the manager says a guest changed, as
 * a window starts or stops drawing a page, and every
 * `GUESTS_READ_AGAIN_MS`, as many changes as come in one go read once, and
 * pushed when they read otherwise than they were last sent.
 */
export const browserState = readOnChange<BrowserState>({
  onChange: (readSoon) => {
    const stopGuests = getBrowserViewManager().onGuestsChanged(readSoon);
    const stopSight = onPageSightChange(readSoon);
    const timer = setInterval(readSoon, GUESTS_READ_AGAIN_MS);
    return () => {
      stopGuests();
      stopSight();
      clearInterval(timer);
    };
  },
  read: browserNow,
});
