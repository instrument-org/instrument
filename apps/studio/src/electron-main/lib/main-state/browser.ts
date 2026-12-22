import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import { PAGE_EDIT_CHANNEL } from "@/shared/browser-guest-channels";
import {
  type BrowserState,
  browserStateOf,
  type MainStateSource,
} from "@instrument-org/workspace/electron";
import { ipcMain } from "electron";
import { isEqual } from "radashi";

/**
 * How often the guests are read again with no change heard: what a guest
 * costs is a reading taken at most this often (`guest-cost.ts`), and what
 * keeps a page busy for a while after its sound stops, or while it
 * downloads, raises no event the manager hears.
 */
export const GUESTS_READ_AGAIN_MS = 5000;

/** Main's state of every in-app browser view, as the browser-view manager reads it now. */
function browserNow(): BrowserState {
  const manager = getBrowserViewManager();
  return browserStateOf(manager, manager.targetIds());
}

/**
 * Main's state of the in-app browser views the browser-view manager keeps,
 * as the host reads it: read again as the manager says a guest changed, as
 * a page's preload says a person entered something into it, and every
 * `GUESTS_READ_AGAIN_MS`, as many changes as come in one go read once, and
 * each field pushed when it reads otherwise than it last did.
 */
export const browserState: MainStateSource<BrowserState> = {
  changes: (push) => {
    let sent = browserNow();
    let isQueued = false;
    let isStopped = false;
    const pushChanged = () => {
      isQueued = false;
      if (isStopped) {
        return;
      }
      const now = browserNow();
      const changed: Partial<BrowserState> = {
        ...(isEqual(now.guests, sent.guests) ? {} : { guests: now.guests }),
        ...(now.pageTabCount === sent.pageTabCount
          ? {}
          : { pageTabCount: now.pageTabCount }),
      };
      sent = now;
      if (Object.keys(changed).length > 0) {
        push(changed);
      }
    };
    // Queued as the change is made, the read runs before any later step of
    // the call that made it, so the push goes out ahead of its answer.
    const readSoon = () => {
      if (!isQueued) {
        isQueued = true;
        queueMicrotask(pushChanged);
      }
    };
    const stopGuests = getBrowserViewManager().onGuestsChanged(readSoon);
    // Read once `page-edits.ts` has marked the page, its listener running
    // in the same turn.
    ipcMain.on(PAGE_EDIT_CHANNEL, readSoon);
    const timer = setInterval(readSoon, GUESTS_READ_AGAIN_MS);
    return () => {
      isStopped = true;
      stopGuests();
      ipcMain.off(PAGE_EDIT_CHANNEL, readSoon);
      clearInterval(timer);
    };
  },
  full: browserNow,
};
