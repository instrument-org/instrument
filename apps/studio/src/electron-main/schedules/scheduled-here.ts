import { type Chat, nextRunTimes } from "@instrument-org/workspace/chats";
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

/** How many chats this computer runs on a schedule that has a run still to come. */
export function countScheduledHere(
  chats: readonly (Pick<Chat, "schedule"> & { archived?: boolean })[],
  here: DeviceId,
  now: number,
): number {
  return chats.filter(
    (chat) =>
      chat.schedule?.runsOn === here && nextRunOf(chat, now) !== undefined,
  ).length;
}
