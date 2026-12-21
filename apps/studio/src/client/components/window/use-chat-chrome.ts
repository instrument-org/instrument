import { type ChatId } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { chatListOptions, chromeOfChats } from "./chat-list-query";
import { keptTabTitles } from "./kept-tab-titles";

/**
 * Every chat title this window has read, kept after its chat leaves the
 * list: a chat deleted elsewhere while its tab is open keeps its name on the
 * tab and its group until the tab goes.
 */
const titlesRead = new Map<ChatId, string>();

/**
 * The chats' titles and rail marks, read from the chat list. A hook of its
 * own so the maps stay the same while the list does, which every tab's title
 * in the strip is drawn from. A title the list hasn't given yet is the one
 * the window last had for it. `listed` is the chats in the list, none until
 * it has been read.
 */
export function useChatChrome() {
  const [kept] = useState(keptTabTitles);
  const chrome = useQuery({
    ...chatListOptions(),
    select: chromeOfChats,
  }).data;
  useEffect(() => {
    for (const [id, title] of chrome?.titles ?? []) {
      titlesRead.set(id, title);
    }
  }, [chrome]);
  return {
    chatMarks: new Map(chrome?.marks),
    chatTitles: new Map<ChatId, string>([
      ...kept.chats,
      ...titlesRead,
      ...(chrome?.titles ?? []),
    ]),
    listed: chrome && new Set(chrome.titles.map(([id]) => id)),
    marks: chrome?.marks ?? [],
  };
}
