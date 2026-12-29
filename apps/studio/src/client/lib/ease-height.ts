import { afterNextPaint } from "@/client/lib/tab-view-state";
import { flushSync } from "react-dom";

/** What each box is easing by now, so a press midway starts from there. */
const easing = new WeakMap<Element, Animation>();

/**
 * Makes `change`, which opens or closes `box`, and eases the box from the
 * height it had to the one it gets, so what is below moves with it. A press's
 * own handler calls it. Past a window's height of movement the rest is taken at
 * once, on the side out of sight: the last of an opening, the first of a
 * closing.
 *
 * What opens grows down from where it is. The browser's scroll anchoring would
 * hold the button under it still instead, and scroll a long text to its end. A
 * closing leaves that to the browser, which keeps the button under the pointer.
 */
export function easeHeight(
  box: HTMLElement | null | undefined,
  { change, opens }: { change: () => void; opens: boolean },
) {
  if (!box) {
    change();
    return;
  }
  const scroller = scrollerOf(box);
  const scrollTop = scroller?.scrollTop ?? 0;
  const from = box.getBoundingClientRect().height;
  if (opens) {
    scroller?.style.setProperty("overflow-anchor", "none");
  }
  // The browser anchors as it draws a frame, so this waits until one is drawn.
  const letGo = () => {
    scroller?.style.removeProperty("overflow-anchor");
  };
  flushSync(change);
  easing.get(box)?.cancel();
  const to = box.getBoundingClientRect().height;
  if (
    from === to ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    void afterNextPaint().then(letGo);
    return;
  }
  const most = window.innerHeight;
  const heights = [Math.min(from, to + most), Math.min(to, from + most)].map(
    (height) => `${height}px`,
  );
  const animation = box.animate(
    { height: heights, maxHeight: heights },
    { duration: 220, easing: "cubic-bezier(0.32, 0.72, 0, 1)" },
  );
  easing.set(box, animation);
  // Measured closed, what is scrolled can be too short for where it was, and
  // the browser moves it to its new end.
  if (scroller && scroller.scrollTop !== scrollTop) {
    scroller.scrollTop = scrollTop;
  }
  const end = () => {
    if (easing.get(box) === animation) {
      easing.delete(box);
      void afterNextPaint().then(letGo);
    }
  };
  animation.addEventListener("finish", end);
  animation.addEventListener("cancel", end);
}

function scrollerOf(box: HTMLElement) {
  let at = box.parentElement;
  while (at && !/auto|scroll/.test(getComputedStyle(at).overflowY)) {
    at = at.parentElement;
  }
  return at;
}
