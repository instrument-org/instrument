import {
  type Chat,
  isUpdateMemoriesChat,
  nextRunTimes,
} from "@instrument-org/workspace/chats";
import { type DeviceId } from "@instrument-org/workspace/device";

/**
 * When a chat runs next on its schedule: nothing for a chat with none, one
 * archived, one paused, or one whose schedule has no run left.
 */
export function nextRunOf(
  chat: Pick<Chat, "schedule"> & { archived?: boolean },
  now: number,
): number | undefined {
  if (!chat.schedule || chat.schedule.paused || chat.archived) {
    return undefined;
  }
  return nextRunTimes(chat.schedule.rule, now, 1)[0];
}

/**
 * How many chats this computer runs on a schedule that has a run still to
 * come. None where only the app's own Update memories chat is scheduled here,
 * paused chats counting as scheduled, since the app doesn't keep running for
 * it alone (`hasScheduledChat`).
 */
export function countScheduledHere(
  chats: readonly (Pick<Chat, "id" | "schedule"> & { archived?: boolean })[],
  here: DeviceId,
  now: number,
): number {
  const scheduled = chats.filter(
    (chat) =>
      chat.schedule?.runsOn === here &&
      !chat.archived &&
      (chat.schedule.paused || nextRunOf(chat, now) !== undefined),
  );
  if (scheduled.every(({ id }) => isUpdateMemoriesChat(id))) {
    return 0;
  }
  return scheduled.filter(({ schedule }) => !schedule?.paused).length;
}
