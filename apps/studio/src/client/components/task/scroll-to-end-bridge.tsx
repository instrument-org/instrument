import { useLayoutEffect } from "react";

import { useMessageScroller } from "../ui/message-scroller";

/**
 * Opens the transcript again whenever `signal` changes: its messages landing,
 * or another session shown in the same scroller. The scroller goes to its end,
 * or back to the place its reader left, and holds it there while what arrived
 * lays out.
 *
 * Renders nothing: the scroll commands come from the provider's context, so
 * they are only reachable below it. Sending a message is not an arrival: its
 * turn is a scroll anchor, and taking the end here would pull it away from the
 * top of the window.
 */
export function ScrollToEndBridge({
  signal,
}: {
  /** Changes whenever the transcript should be opened afresh. */
  signal: string;
}) {
  const { open } = useMessageScroller();
  useLayoutEffect(() => {
    open();
  }, [open, signal]);
  return null;
}
