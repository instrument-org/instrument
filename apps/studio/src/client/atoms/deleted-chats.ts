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

/** Whether this window knows a chat is deleted. */
export function isKnownDeleted(chat: ChatId): boolean {
  return getDefaultStore().get(deletedChatsAtom).has(chat);
}

/** Has everything that leads to these chats go: they are deleted, or for `gone`, not coming back. */
export function chatsLeft(
  chats: readonly ChatId[],
  how: "gone" | "undoable" = "undoable",
) {
  getDefaultStore().set(
    deletedChatsAtom,
    (known) =>
      new Map([...known, ...chats.map((chat) => [chat, how] as const)]),
  );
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
