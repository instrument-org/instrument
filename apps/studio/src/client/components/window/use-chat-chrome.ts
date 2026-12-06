import { type ChatId } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { chatListOptions, chromeOfChats } from "./chat-list-query";

/**
 * The chats' titles and rail marks, read from the chat list. A hook of its
 * own so the maps stay the same while the list does, which every tab's title
 * in the strip is drawn from. `isRead` is false until the list has been read.
 */
export function useChatChrome() {
  const chrome = useQuery({
    ...chatListOptions(),
    select: chromeOfChats,
  }).data;
  return {
    chatMarks: new Map(chrome?.marks),
    chatTitles: new Map<ChatId, string>(chrome?.titles),
    isRead: chrome !== undefined,
    marks: chrome?.marks ?? [],
  };
}
