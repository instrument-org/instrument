import type { GuestRecord } from "./guest-registry";

import { personJustUsedTab } from "./external-app-links";
import { isTabGuest } from "./guest-registry";

/**
 * Whether a page may go into HTML full screen (a video's full-screen button,
 * `requestFullscreen()`), which takes the whole app window into full screen
 * and, on macOS, onto a Space of its own. Only a tab's guest a person is
 * looking at and just used may: the guest a slot in its window shows rather
 * than parks, in the focused window, clicked, tapped or typed in within the
 * last few seconds. Chromium's own user-gesture check counts an agent's CDP
 * click as a gesture; the guest's record of input leaves it out (see
 * `noteUserInput`).
 *
 * A page already in full screen may always ask again (a player moving full
 * screen to another element): Electron never answers a refused request, so
 * refusing one would leave the page waiting with its exit stuck behind it.
 */
export function mayEnterFullScreen(
  guest: {
    record:
      | (Pick<GuestRecord, "htmlFullScreen" | "role" | "userInputAt"> & {
          entry?: null | object;
        })
      | undefined;
    /** Whether a slot in the guest's window shows it, as the renderer pool last reported. */
    shown: boolean;
    windowFocused: boolean;
  },
  now = Date.now(),
): boolean {
  if (isTabGuest(guest.record) && guest.record?.htmlFullScreen === true) {
    return true;
  }
  return (
    guest.shown && guest.windowFocused && personJustUsedTab(guest.record, now)
  );
}
