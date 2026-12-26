import { newChatBoxesAtom } from "@/client/drafts/new-chat-box";
import {
  type Draft,
  holdsSomething,
  isOnItsWay,
  isUntouched,
} from "@/shared/drafts";
import { type WindowTab } from "@/shared/window/window-tab";
import { type ChatId } from "@instrument-org/workspace/client";
import { useAtomValue } from "jotai";
import { draftOfTab } from "@/shared/window/tab-model";

/**
 * The drafts worth coming back to, for the inbox. Only a draft holding
 * something is a draft to come back to; one being written with nothing in it
 * yet is its window's alone, one being sent is already its chat, and one just
 * discarded is gone unless its Undo brings it back. One still as a link or a
 * button made it (`isUntouched`) has nothing of the person's. A reply waiting in a
 * chat's box belongs to that chat and is read there rather than listed here,
 * until the chat is deleted: then it is listed, so its words can be sent as a
 * chat of their own. One a tab in any window is writing is that tab's, so it
 * is not listed either: the one each tab's address names, and the one this
 * window's box for it writes into, every window's group tabs being one record.
 *
 * A hook, so the React Compiler keeps the list until one of these changes:
 * worked out among the window's later hooks, it would be new on every render,
 * and with it the shell every screen reads.
 */
export function useListedDrafts({
  discardingIds,
  drafts,
  listedChats,
  startingIds,
  tabs,
}: {
  discardingIds: ReadonlySet<string>;
  drafts: Draft[];
  /** The chats there are, or undefined until the list has been read. */
  listedChats: ReadonlySet<ChatId> | undefined;
  startingIds: ReadonlySet<string>;
  tabs: readonly WindowTab[];
}) {
  const newChatBoxes = useAtomValue(newChatBoxesAtom);
  const inTabs = new Set(
    tabs.flatMap((tab) => [
      draftOfTab(tab),
      newChatBoxes[tab.id]?.draftId ?? undefined,
    ]),
  );
  return drafts.filter(
    (draft) =>
      !isOnItsWay(draft) &&
      (draft.chatId === undefined ||
        listedChats?.has(draft.chatId) === false) &&
      holdsSomething(draft) &&
      !isUntouched(draft) &&
      !inTabs.has(draft.id) &&
      !startingIds.has(draft.id) &&
      !discardingIds.has(draft.id),
  );
}
