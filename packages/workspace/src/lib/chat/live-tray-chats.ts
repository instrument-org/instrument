import { isEqual } from "radashi";

import { liveChatList } from "./live-chat-list";
import { type TrayChat, trayChatsOf } from "./tray-chats";

/**
 * The chats the menu bar's menu can show (`trayChatsOf`), whole at first and
 * again only when what the menu reads of them changes, until `signal`
 * aborts: a reply streaming in a chat nobody lists, or a step that keeps its
 * first line, sends nothing.
 */
export async function* liveTrayChats(
  signal: AbortSignal | undefined,
): AsyncGenerator<TrayChat[]> {
  let sent: TrayChat[] | undefined;
  for await (const chats of liveChatList(signal)) {
    const shown = trayChatsOf(chats);
    if (sent === undefined || !isEqual(sent, shown)) {
      sent = shown;
      yield shown;
    }
  }
}
