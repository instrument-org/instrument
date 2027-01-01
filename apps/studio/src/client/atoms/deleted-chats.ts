import { type ChatId } from "@instrument-org/workspace/client";
import { atom, getDefaultStore } from "jotai";

/**
 * The chats this window knows are deleted: `undoable` from the press of
 * Delete, or from hearing of one made in another window or on another
 * computer, and `gone` once the chat is removed for good or its folder is
 * found missing. A chat that comes back is taken out.
 *
 * Everything in the window that leads to a chat goes by it, whichever way
 * the chat was deleted: its tabs close and come back (`useDeletedChatTabs`),
 * and its bookmarks and closed tabs are left out of what is shown.
 */
export const deletedChatsAtom = atom<ReadonlyMap<ChatId, "gone" | "undoable">>(
  new Map(),
);

/**
 * The drafts deleted here whose Undo is still on offer, by id: out of Drafts
 * and with their tabs closed (`useDeletedChatTabs`), but not removed until
 * the offer goes (`useDiscardDrafts`).
 */
export const discardingDraftsAtom = atom<ReadonlySet<string>>(
  new Set<string>(),
);

/** Whether this window knows a chat is deleted. */
export function isKnownDeleted(chat: ChatId): boolean {
  return getDefaultStore().get(deletedChatsAtom).has(chat);
}

/** Chats and drafts deleted in one change, so their tabs close together and the window moves on once. */
const leftAtom = atom(
  null,
  (
    _get,
    set,
    {
      chats,
      drafts,
      how,
    }: {
      chats: readonly ChatId[];
      drafts: readonly string[];
      how: "gone" | "undoable";
    },
  ) => {
    set(
      deletedChatsAtom,
      (known) =>
        new Map([...known, ...chats.map((chat) => [chat, how] as const)]),
    );
    if (drafts.length > 0) {
      set(discardingDraftsAtom, (known) => new Set([...known, ...drafts]));
    }
  },
);

/** Has everything that leads to these chats go: they are deleted, or for `gone`, not coming back. `drafts` go with them. */
export function chatsLeft(
  chats: readonly ChatId[],
  how: "gone" | "undoable" = "undoable",
  drafts: readonly string[] = [],
) {
  getDefaultStore().set(leftAtom, { chats, drafts, how });
}

/** Brings back what led to these chats, for those that were deleted. */
export function chatsCameBack(chats: readonly ChatId[]) {
  const store = getDefaultStore();
  if (chats.some((chat) => store.get(deletedChatsAtom).has(chat))) {
    store.set(
      deletedChatsAtom,
      (known) => new Map([...known].filter(([chat]) => !chats.includes(chat))),
    );
  }
}
