import { type Chat } from "./chats";

/**
 * A chat as the menu bar's menu reads it: its row's title, where it stands,
 * when it last moved and its schedule, with only the first line of what its
 * row says.
 */
export type TrayChat = Pick<
  Chat,
  "id" | "lastUserMessageAt" | "schedule" | "status" | "title" | "unread"
> & {
  /** Where the chat stands (`Chat.latest`), its text cut to its first line. */
  latest?: { at: number; text: string };
  /** The step the chat's own turn is on, cut to its first line. `latest` says how its tasks are doing. */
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
    const step = chat.ownStep;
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
        unread: chat.unread,
      },
    ];
  });
}
