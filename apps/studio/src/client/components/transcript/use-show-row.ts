import { centeringJump } from "@/client/components/task/chat-find";
import { useMessageScroller } from "@/client/components/ui/message-scroller";
import { useOptionalFarRows } from "@/client/components/ui/scroll-owner/far-rows-context";
import { keepDrawn } from "@/client/components/ui/scroll-owner/keep-drawn";

/** Who keeps the turn drawn that a line in the transcript scrolled to. */
const KEEPS = "shown-row";

/**
 * Scrolls the transcript `from` is in to an element of one of its turns,
 * drawing the turn first where it is a box, unless it is in view already.
 */
export function useShowRow() {
  const { releaseAutoScroll, scrollToMessage } = useMessageScroller();
  const farRows = useOptionalFarRows();
  return async (
    from: Element | null,
    { selector, turn }: { selector: string; turn: string },
  ) => {
    const viewport = from?.closest<HTMLElement>(
      '[data-slot="message-scroller-viewport"]',
    );
    if (!viewport) {
      return;
    }
    if (farRows) {
      await keepDrawn(farRows, viewport, KEEPS, new Set([turn]));
    }
    const element = viewport.querySelector(selector);
    if (!element) {
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(element);
    const jump = centeringJump(range, viewport);
    if (jump) {
      releaseAutoScroll();
      scrollToMessage(jump.messageId, {
        align: "start",
        scrollMargin: jump.margin,
      });
    }
  };
}
