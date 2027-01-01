import {
  carry,
  carryChips,
  carryWords,
  noteLeft,
  sentSpots,
  takeLeft,
} from "@/client/lib/carry";
import { type RefObject, useLayoutEffect } from "react";

const FRAME = '[data-slot="composer-frame"]';
const keyOf = (words: string) => `new-chat:${words}`;

/** Notes where a new tab's box and what is in it stand as they are sent, for the chat they start to come from. */
export function noteNewTabLeft(words: string, column: HTMLElement | null) {
  noteLeft(keyOf(words), {
    box: column?.querySelector(FRAME)?.getBoundingClientRect(),
    sent: sentSpots(column),
  });
}

/**
 * Brings a chat up from the new tab that started it: the box goes down from
 * where it stood there to the chat's foot, and the words and files in it go
 * up to be the first message.
 */
export function useArrivalFromNewTab({
  columnRef,
  contentRef,
  words,
}: {
  columnRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  words: string | undefined;
}) {
  useLayoutEffect(() => {
    const from = words === undefined ? undefined : takeLeft(keyOf(words));
    const frame = columnRef.current?.querySelector<HTMLElement>(FRAME);
    if (from?.box && frame) {
      carry(frame, from.box);
    }
    const content = contentRef.current;
    if (from?.sent && content && carryWords(content, from.sent)) {
      carryChips(content, from.sent.chips ?? new Map());
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, as the chat comes up
  }, []);
}
