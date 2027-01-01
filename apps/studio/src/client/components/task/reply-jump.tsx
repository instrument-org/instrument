import { useMessageScroller } from "@/client/components/ui/message-scroller";
import { useOptionalFarRows } from "@/client/components/ui/scroll-owner/far-rows-context";
import {
  drawn,
  keepDrawn,
  turnSelector,
} from "@/client/components/ui/scroll-owner/keep-drawn";
import { cardsDrawnIn } from "@/client/components/message-card-sends";
import { useGroupTab } from "@/client/components/window/group-tab";
import { listDrawnIn } from "@/client/components/list-answers";
import {
  type InChat,
  listReplyJump,
} from "@/client/components/window/reply-jumps";
import { type StoreId } from "@instrument-org/workspace/client";
import { type RefObject, useEffect, useEffectEvent } from "react";

import { centeringJump } from "./chat-find";

/** Who keeps the turn drawn that a file's reply is in. */
const KEEPS = "file-reply";

/**
 * Scrolls the conversation to a file's card, or to the message it was sent
 * with, when the chat's files list asks (`reply-jumps.ts`), and to a message
 * card or a list when the chip of a press on it does, which it rings for a
 * moment. The messages up to it load first, and its turn is drawn where it is
 * a box.
 */
export function ReplyJump({
  contentRef,
  loadOlderThrough,
  loadOlderToPart,
}: {
  contentRef: RefObject<HTMLElement | null>;
  /** Asks for nothing when the transcript holds the message. */
  loadOlderThrough: (id: StoreId.Message) => Promise<boolean>;
  /** Answers the message the part is in, or nothing where the chat has none. */
  loadOlderToPart: (id: StoreId.Part) => Promise<StoreId.Message | undefined>;
}) {
  const tabId = useGroupTab()?.id;
  const { releaseAutoScroll, scrollToMessage } = useMessageScroller();
  const farRows = useOptionalFarRows();
  const jump = useEffectEvent(async (to: InChat) => {
    const content = contentRef.current;
    const viewport = content?.closest<HTMLElement>(
      '[data-slot="message-scroller-viewport"]',
    );
    if (!content || !viewport) {
      return;
    }
    releaseAutoScroll();
    const messageId =
      "list" in to ? await loadOlderToPart(to.list.partId) : to.messageId;
    if (messageId === undefined) {
      return;
    }
    await loadOlderThrough(messageId);
    await drawn(() => turnHaving(content, messageId) !== undefined);
    const turn = turnHaving(content, messageId);
    if (turn === undefined) {
      return;
    }
    if (farRows) {
      await keepDrawn(farRows, viewport, KEEPS, new Set([turn]));
    }
    const rows = [...content.querySelectorAll(turnSelector(turn))];
    const last = (selector: string) =>
      rows.flatMap((row) => [...row.querySelectorAll(selector)]).at(-1);
    // A card drawn from the copy a reply kept goes by the copy's path, so the
    // reply's files stand in for it.
    const card =
      "cards" in to
        ? cardsDrawnIn(content, to.cards)
        : "list" in to
          ? listDrawnIn(content, to.list)
          : undefined;
    const target =
      card ??
      content.querySelector(
        `[data-message-id="${CSS.escape(messageId)}"] [data-slot="sent-with-message"]`,
      ) ??
      ("path" in to
        ? last(`[data-card-path="${CSS.escape(to.path)}"]`)
        : undefined) ??
      last("[data-reply-files]") ??
      rows[0];
    if (!target) {
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(target);
    const place = centeringJump(range, viewport);
    if (place) {
      scrollToMessage(place.messageId, {
        align: "start",
        scrollMargin: place.margin,
      });
    }
    if (card) {
      ring(card);
    }
  });
  useEffect(
    () =>
      tabId === undefined
        ? undefined
        : listReplyJump(tabId, (to) => {
            void jump(to);
          }),
    [tabId],
  );
  return null;
}

/** Rings a card for a moment, from the start again when it is ringed already. */
function ring(card: HTMLElement) {
  card.removeAttribute("data-box-flash");
  // Read between the two, so the browser sees the ring go and come back.
  card.getBoundingClientRect();
  card.setAttribute("data-box-flash", "");
  card.addEventListener(
    "animationend",
    () => {
      card.removeAttribute("data-box-flash");
    },
    { once: true },
  );
}

/**
 * The drawn turn a message is in: the last one begun at or before it, since
 * a turn goes by its first message's id and ids are in the order they were
 * made.
 */
function turnHaving(content: Element, messageId: string): string | undefined {
  return [...content.querySelectorAll<HTMLElement>("[data-turn-id]")]
    .flatMap((row) => row.dataset.turnId ?? [])
    .findLast((turn) => turn <= messageId);
}
