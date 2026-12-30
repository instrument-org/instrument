import { useMessageScroller } from "@/client/components/ui/message-scroller";
import { useOptionalFarRows } from "@/client/components/ui/scroll-owner/far-rows-context";
import {
  drawn,
  keepDrawn,
  turnSelector,
} from "@/client/components/ui/scroll-owner/keep-drawn";
import { useGroupTab } from "@/client/components/window/group-tab";
import {
  type FileInChat,
  listReplyJump,
} from "@/client/components/window/reply-jumps";
import { type StoreId } from "@instrument-org/workspace/client";
import { type RefObject, useEffect, useEffectEvent } from "react";

import { centeringJump } from "./chat-find";

/** Who keeps the turn drawn that a file's reply is in. */
const KEEPS = "file-reply";

/**
 * Scrolls the conversation to a file's card, or to the message it was sent
 * with, when the chat's files list asks (`reply-jumps.ts`), loading the
 * messages up to it and drawing its turn first where it is a box.
 */
export function ReplyJump({
  contentRef,
  loadOlderThrough,
}: {
  contentRef: RefObject<HTMLElement | null>;
  /** Asks for nothing when the transcript holds the message. */
  loadOlderThrough: (id: StoreId.Message) => Promise<boolean>;
}) {
  const tabId = useGroupTab()?.id;
  const { releaseAutoScroll, scrollToMessage } = useMessageScroller();
  const farRows = useOptionalFarRows();
  const jump = useEffectEvent(async ({ messageId, path }: FileInChat) => {
    const content = contentRef.current;
    const viewport = content?.closest<HTMLElement>(
      '[data-slot="message-scroller-viewport"]',
    );
    if (!content || !viewport) {
      return;
    }
    releaseAutoScroll();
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
    const target =
      content.querySelector(
        `[data-message-id="${CSS.escape(messageId)}"] [data-slot="sent-with-message"]`,
      ) ??
      last(`[data-card-path="${CSS.escape(path)}"]`) ??
      last("[data-reply-files]") ??
      rows[0];
    if (!target) {
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(target);
    const to = centeringJump(range, viewport);
    if (to) {
      scrollToMessage(to.messageId, {
        align: "start",
        scrollMargin: to.margin,
      });
    }
  });
  useEffect(
    () =>
      tabId === undefined
        ? undefined
        : listReplyJump(tabId, (file) => {
            void jump(file);
          }),
    [tabId],
  );
  return null;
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
