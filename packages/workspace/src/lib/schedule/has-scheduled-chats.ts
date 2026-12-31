import { type Chat } from "../chat/chats";
import { nextRunTimes } from "./run-times";
import { isUpdateMemoriesChat } from "./update-memories-chat";
import { type DeviceId } from "../../schemas/device-id";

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
 * Whether any of `chats` is scheduled, paused ones included, and whether any
 * is on the computer `here`. The app's own Update memories chat is left out:
 * nobody asked for it, so it alone neither keeps the app running nor counts as
 * the person having met scheduled chats.
 */
export function hasScheduledChat(
  chats: readonly Chat[],
  here: DeviceId,
): { any: boolean; here: boolean } {
  const now = Date.now();
  const scheduled = chats.filter(
    (chat) => !isUpdateMemoriesChat(chat.id) && isScheduled(chat, now),
  );
  return {
    any: scheduled.length > 0,
    here: scheduled.some(({ schedule }) => schedule?.runsOn === here),
  };
}
