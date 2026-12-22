import { isEqual } from "radashi";

import { type Chat } from "./chats";
import { liveChatList } from "./live-chat-list";

/**
 * A chat as the menu bar's menu reads it: its row's title, where it stands,
 * when it last moved and its schedule, with only the first line of what its
 * row says.
 */
export type TrayChat = Pick<
  Chat,
  "id" | "lastUserMessageAt" | "schedule" | "status" | "title"
> & {
  /** Where the chat stands (`Chat.latest`), its text cut to its first line. */
  latest?: { at: number; text: string };
  /** The step the chat's own turn is on, or else its first task at work's, cut to its first line. */
  step?: string;
};

function firstLine(text: string): string {
  return text.split("\n", 1)[0] ?? text;
}

/**
 * The chats the menu bar's menu can show, in the list's order, as it reads
 * them (`TrayChat`): those at work and those with a schedule, archived ones
 * left out.
 */
export function trayChatsOf(chats: readonly Chat[]): TrayChat[] {
  return chats.flatMap((chat) => {
    if (
      chat.archived ||
      (chat.status !== "working" && chat.schedule === undefined)
    ) {
      return [];
    }
    const step = chat.ownStep ?? chat.runningTasks[0]?.step;
    return [
      {
        id: chat.id,
        lastUserMessageAt: chat.lastUserMessageAt,
        ...(chat.latest && {
          latest: { at: chat.latest.at, text: firstLine(chat.latest.text) },
        }),
        ...(chat.schedule && { schedule: chat.schedule }),
        status: chat.status,
        ...(step !== undefined && { step: firstLine(step) }),
        title: chat.title,
      },
    ];
  });
}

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
