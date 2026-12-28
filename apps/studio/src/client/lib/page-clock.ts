import type { AnimationEvent } from "react";

/**
 * Plays an element's looping CSS animations, its pseudo-elements' included,
 * from the page's own clock, so every loop of one length is at the same point
 * wherever it is on screen, as `WorkingMark` is.
 */
function playFromPageClock(element: HTMLElement | null) {
  // jsdom has no Web Animations.
  if (!element || !("getAnimations" in element)) {
    return;
  }
  for (const animation of element.getAnimations({ subtree: true })) {
    animation.startTime = 0;
  }
}

/**
 * The props that keep an element's loop on the page's clock: from its first
 * paint, and again when it is hidden and shown, which makes a new animation.
 */
export const onPageClock = {
  onAnimationStart: (event: AnimationEvent<HTMLElement>) => {
    playFromPageClock(event.currentTarget);
  },
  ref: playFromPageClock,
};
