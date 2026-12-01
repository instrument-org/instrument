import { keepListening } from "@/client/lib/keep-listening";
import { rpcClient } from "@/client/rpc/client";
import { useSetAtom } from "jotai";
import { useEffect } from "react";

import { keptScreensAtom } from "./kept-screens";

/** The attribute naming the tab of each screen a side draws, up or kept out of sight. */
export const KEPT_SCREEN = "data-kept-screen";

/** The longest the main process waits to hear a change in what the window keeps out of sight. */
const REPORT_EVERY_MS = 1000;

/** Media events that change whether a screen plays; captured, since they do not bubble. */
const MEDIA_EVENTS = ["ended", "pause", "play", "volumechange"] as const;

/**
 * Tells the main process which screens this window keeps drawn out of sight
 * and whether each plays, and lets go of one when critical memory puts it
 * away (`kept-screens.ts` in main). A screen out of sight is one under an
 * `inert` ancestor: a screen kept behind the tab up, or one of a group
 * behind the group up. It is drawn afresh from its address when next shown.
 */
export function useKeptScreensInMain() {
  const setKept = useSetAtom(keptScreensAtom);
  useEffect(() => followKeptScreens(setKept), [setKept]);
}

/** Reports the screens kept out of sight until the returned stop, and lets go of each main puts away. */
function followKeptScreens(
  setKept: (update: (kept: readonly string[]) => readonly string[]) => void,
): () => void {
  const controller = new AbortController();
  let last: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const report = () => {
    timer = undefined;
    const screens = new Map<string, boolean>();
    for (const element of outOfSight()) {
      const id = element.getAttribute(KEPT_SCREEN);
      if (id !== null) {
        screens.set(id, screens.get(id) === true || isPlaying(element));
      }
    }
    const sent = [...screens].map(([id, playing]) => ({ id, playing }));
    const key = JSON.stringify(sent);
    if (key === last) {
      return;
    }
    last = key;
    rpcClient.window.noteKeptScreens.call({ screens: sent }).catch(() => {
      // Sent again with the next change.
      last = undefined;
    });
  };
  const schedule = () => {
    timer ??= setTimeout(report, REPORT_EVERY_MS);
  };
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, {
    attributeFilter: ["inert", KEPT_SCREEN],
    attributes: true,
    childList: true,
    subtree: true,
  });
  for (const type of MEDIA_EVENTS) {
    document.addEventListener(type, schedule, {
      capture: true,
      signal: controller.signal,
    });
  }
  schedule();
  void keepListening({
    signal: controller.signal,
    start: (signal) =>
      rpcClient.window.events.putAwayScreen.call(undefined, { signal }),
    onEach: ({ id }) => {
      // Shown again since main chose it: it stays.
      if (outOfSight().some((each) => each.getAttribute(KEPT_SCREEN) === id)) {
        setKept((kept) => kept.filter((each) => each !== id));
      }
    },
  });
  return () => {
    controller.abort();
    observer.disconnect();
    clearTimeout(timer);
  };
}

/** The screens drawn out of sight. */
function outOfSight(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(`[${KEPT_SCREEN}]`)].filter(
    (element) => element.closest("[inert]") !== null,
  );
}

/** Whether a film or sound in the screen plays where a person can hear it. */
function isPlaying(element: HTMLElement): boolean {
  return [...element.querySelectorAll("audio, video")].some(
    (media) =>
      media instanceof HTMLMediaElement &&
      !media.paused &&
      !media.ended &&
      !media.muted &&
      media.volume > 0,
  );
}
