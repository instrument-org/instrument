import { type ChatId } from "@instrument-org/workspace/electron";

import { removeChatBookmarkOps } from "@/shared/chat-bookmarks";

import { applyBookmarkOpsFromMain, readBookmarks } from "./serve-bookmarks";

/** Takes away every bookmark of a chat that was removed for good. */
export async function removeChatBookmarks(chat: ChatId): Promise<void> {
  const { bookmarks } = await readBookmarks();
  const ops = removeChatBookmarkOps(bookmarks, chat);
  if (ops.length > 0) {
    await applyBookmarkOpsFromMain(ops);
  }
}
