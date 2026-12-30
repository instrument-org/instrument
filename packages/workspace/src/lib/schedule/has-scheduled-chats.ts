import { type Chat } from "../chat/chats";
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

/** Whether any of `chats` is scheduled, paused ones included. */
export function hasScheduledChat(chats: readonly Chat[]): boolean {
  const now = Date.now();
  return chats.some((chat) => isScheduled(chat, now));
}
