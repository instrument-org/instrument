import { useIsPresent } from "motion/react";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { DetachedPageSwitch } from "./kit/setup-page-switch";

/** How long the page on screen is left to settle before a rehearsal starts. */
const START_MS = 1500;

/** How long each rehearsed page is up: its slide in and its picture's motion. */
const PAGE_MS = 900;

/**
 * Plays setup's pages arriving, out of sight: drawn at 1% opacity over the
 * window, inert, then gone. The GPU compiles what a kind of drawing needs
 * the first time it draws it, which on an app's first launch on a computer
 * stalls a slide by 100 to 500 ms. Drawn here while the page on screen is
 * still, the slide the person sees finds it compiled. The motion matters as
 * much as the content: a still copy leaves out what redrawing part of a
 * moving page needs. It stops as the page it is drawn in starts to leave.
 */
export function SetupRehearsal({
  onDone,
  pages,
  sharedHero,
}: {
  onDone?: () => void;
  pages: readonly { key: string; node: ReactNode }[];
  sharedHero?: readonly string[];
}) {
  const [index, setIndex] = useState<null | number>(null);
  const count = pages.length;
  useEffect(() => {
    const timers = Array.from({ length: count + 1 }, (_, at) =>
      window.setTimeout(
        () => {
          setIndex(at);
          if (at === count) {
            onDone?.();
          }
        },
        START_MS + at * PAGE_MS,
      ),
    );
    return () => {
      for (const timer of timers) {
        window.clearTimeout(timer);
      }
    };
  }, [count, onDone]);
  const isPresent = useIsPresent();
  const page = index === null ? undefined : pages[index];
  if (!isPresent || index === null || page === undefined) {
    return null;
  }
  return createPortal(
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0 z-60 flex flex-col opacity-1"
      inert
    >
      <DetachedPageSwitch depth={index} page={page.key} sharedHero={sharedHero}>
        {page.node}
      </DetachedPageSwitch>
    </div>,
    document.body,
  );
}
