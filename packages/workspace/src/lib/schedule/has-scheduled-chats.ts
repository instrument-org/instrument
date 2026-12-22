import { type Chat } from "../chat/chats";
import { liveChatList } from "../chat/live-chat-list";
import { nextRunTimes } from "./run-times";

/**
 * Whether a chat is scheduled: not archived, with a schedule that is paused
 * or has a run still to come, on whichever computer it runs.
 */
function isScheduled(chat: Chat, now: number): boolean {
  const { schedule } = chat;
  return (
    !chat.archived &&
    schedule !== undefined &&
    (schedule.paused || nextRunTimes(schedule.rule, now, 1).length > 0)
  );
}

/**
 * Whether the workspace has a scheduled chat, paused ones included: first
 * as the chat list is read, then each time that changes.
 */
export async function* liveHasScheduledChats(
  signal: AbortSignal | undefined,
): AsyncGenerator<boolean> {
  let last: boolean | undefined;
  for await (const chats of liveChatList(signal)) {
    const now = Date.now();
    const has = chats.some((chat) => isScheduled(chat, now));
    if (has !== last) {
      last = has;
      yield has;
    }
  }
}
