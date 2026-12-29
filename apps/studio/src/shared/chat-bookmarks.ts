import { ChatIdSchema, type ChatId } from "@instrument-org/workspace/client";
import { instrumentLinkOf } from "@instrument-org/shared";

import { type Bookmark, type BookmarkOp, type Bookmarks } from "./bookmarks";

/** The chat a bookmark is of, however its address is spelled; none for any other bookmark. */
export function chatOfBookmark({
  url,
}: Pick<Bookmark, "url">): ChatId | undefined {
  const link = instrumentLinkOf(url);
  return link?.kind === "chat"
    ? ChatIdSchema.safeParse(link.name).data
    : undefined;
}

/** The ops that take every bookmark of a chat away. */
export function removeChatBookmarkOps(
  { bookmarks }: Pick<Bookmarks, "bookmarks">,
  chat: ChatId,
): BookmarkOp[] {
  return bookmarks
    .filter((bookmark) => chatOfBookmark(bookmark) === chat)
    .map(({ id }) => ({ id, type: "remove" }));
}
