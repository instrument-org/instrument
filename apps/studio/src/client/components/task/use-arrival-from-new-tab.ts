import {
  carry,
  carryWords,
  noteLeft,
  takeLeft,
  wordsSpot,
} from "@/client/lib/carry";
import { type RefObject, useLayoutEffect, useState } from "react";

const FRAME = '[data-slot="composer-frame"]';
const keyOf = (words: string) => `new-chat:${words}`;

/** Notes where a new tab's box and its words stand as they are sent, for the chat they start to come from. */
export function noteNewTabLeft(words: string, column: HTMLElement | null) {
  noteLeft(keyOf(words), {
    box: column?.querySelector(FRAME)?.getBoundingClientRect(),
    words: wordsSpot(column),
  });
}

/**
 * Brings a chat up from the new tab that started it: the box goes down from
 * where it stood there to the chat's foot, and the words in it go up to be
 * the first message. Returns the words while they are on their way, for the
 * message drawn from them to stay up rather than the stored one taking its
 * place part way.
 */
export function useArrivalFromNewTab({
  columnRef,
  contentRef,
  sentPrompt,
}: {
  columnRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  sentPrompt: string | undefined;
}): string | undefined {
  const [arriving, setArriving] = useState<string>();
  useLayoutEffect(() => {
    const from =
      sentPrompt === undefined ? undefined : takeLeft(keyOf(sentPrompt));
    const frame = columnRef.current?.querySelector<HTMLElement>(FRAME);
    if (from?.box && frame) {
      carry(frame, from.box);
    }
    const message =
      from?.words &&
      contentRef.current &&
      carryWords(contentRef.current, from.words);
    if (!message) {
      return;
    }
    setArriving(sentPrompt);
    const done = () => {
      setArriving(undefined);
    };
    message.addEventListener("finish", done);
    message.addEventListener("cancel", done);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, as the chat comes up
  }, []);
  return arriving;
}
