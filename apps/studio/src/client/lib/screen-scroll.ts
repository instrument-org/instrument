/**
 * Asks a viewer that moves its pages itself, with no scroller of the
 * browser's in it, to go on by most of a screen. `detail` is 1 for down and
 * -1 for up.
 */
export const SCREEN_SCROLL_EVENT = "instrument:screen-scroll";

/** Marks the element of such a viewer that answers the event. */
export const SCREEN_SCROLL_ATTRIBUTE = "data-screen-scroll";

/** How much of a view's height one screen moves it, leaving a line or two to read on from. */
export const SCREEN_SCROLL_SHARE = 0.875;
