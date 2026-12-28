import {
  DRIVEN_SLEEP_AFTER_MS,
  SLEEP_AFTER_MS,
  SLEEP_RECHECK_MS,
} from "@instrument-org/workspace/electron";

import type { BrowserEntry } from "./entry";
import { restGuest, unrestGuest } from "./guest-sleep";

// A page a slot shows still draws every frame while its window is minimized or
// behind another app's, since every guest has background throttling off for
// the agent. In a window nobody can see, such a page rests: throttling comes
// back on, so Chromium treats it as it does a tab in a covered window. It
// keeps its place on screen and its element stays visible, so it draws again
// as the window does, and an agent's next command wakes it first (`wakeGuest`).
// A page an agent used stays awake 2 minutes after its last command, whether or
// not the agent is still at work.

/** Follows which windows are out of view, and rests the pages up in them. */
export function createCoveredPages({
  mayRest,
  pages,
}: {
  /** Whether nothing the page is doing needs it drawing (`mayGuestRest`). */
  mayRest: (entry: BrowserEntry) => boolean;
  pages: () => Iterable<BrowserEntry>;
}) {
  // The next look at each covered window's pages, by the window's contents.
  const looks = new Map<number, ReturnType<typeof setTimeout>>();

  const pagesOf = (hostId: number) =>
    [...pages()].filter((entry) => entry.hostId === hostId);

  const look = (hostId: number) => {
    for (const entry of pagesOf(hostId)) {
      if (
        !entry.resting &&
        Date.now() - entry.lastSentByAgentAt >= DRIVEN_SLEEP_AFTER_MS &&
        mayRest(entry)
      ) {
        restGuest(entry);
      }
    }
    schedule(hostId, SLEEP_RECHECK_MS);
  };

  // Looked at for as long as the window is covered: an agent's command wakes a
  // page, a page can go up in a covered window, and sound ends unannounced.
  const schedule = (hostId: number, delay: number) => {
    const timer = setTimeout(() => {
      look(hostId);
    }, delay);
    timer.unref();
    looks.set(hostId, timer);
  };

  const forget = (hostId: number) => {
    clearTimeout(looks.get(hostId));
    looks.delete(hostId);
  };

  return {
    /** The window is gone. */
    forget,
    /** Whether any of the window can be seen, as its page's visibility says. */
    setInView: (hostId: number, inView: boolean) => {
      if (!inView) {
        if (!looks.has(hostId)) {
          schedule(hostId, SLEEP_AFTER_MS);
        }
        return;
      }
      forget(hostId);
      for (const entry of pagesOf(hostId)) {
        unrestGuest(entry);
      }
    },
  };
}
