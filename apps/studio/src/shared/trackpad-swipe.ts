import { z } from "zod";

/**
 * A two-finger swipe for history as it goes, by the Mac module's recognizer
 * (`native/mac-helper/addon/swipe.m`).
 */
export const TrackpadSwipeSchema = z.object({
  direction: z.enum(["back", "forward"]),
  /** Which swipe it is, the same from its first step to its last. */
  id: z.number(),
  /** How far it is toward going through, 0 to 1; let go at 1, it does. */
  progress: z.number(),
  state: z.enum(["pulling", "released", "canceled"]),
  /** Where the pointer is, from the window's top left in the window's own px. */
  x: z.number(),
  y: z.number(),
});

export type TrackpadSwipe = z.output<typeof TrackpadSwipeSchema>;

/**
 * Whether what is at a point of this document keeps a sideways swipe for
 * itself, by `overscroll-behavior`: the document, or a box around the point
 * with more to show sideways. Main runs its source inside a web page, so it
 * reads nothing outside itself.
 */
export function keepsSwipe(x: number, y: number): boolean {
  let element: Element | null = document.elementFromPoint(x, y);
  while (element?.shadowRoot) {
    const inner: Element | null = element.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === element) {
      break;
    }
    element = inner;
  }
  while (element) {
    const style = getComputedStyle(element);
    const isPage =
      element === document.documentElement || element === document.body;
    if (
      style.overscrollBehaviorX !== "auto" &&
      (isPage ||
        (/auto|scroll/.test(style.overflowX) &&
          element.scrollWidth > element.clientWidth))
    ) {
      return true;
    }
    const root: Node = element.getRootNode();
    element =
      element.assignedSlot ??
      element.parentElement ??
      (root instanceof ShadowRoot ? root.host : null);
  }
  return false;
}
