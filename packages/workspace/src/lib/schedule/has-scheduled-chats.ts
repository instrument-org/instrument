import { type Chat } from "../chat/chats";
import { nextRunTimes } from "./run-times";
import { isUpdateMemoriesChat } from "./update-memories-chat";
import { type DeviceId } from "../../schemas/device-id";

/**
 * When a chat's schedule has its next run time, paused or not, on whichever
 * computer it runs: nothing where it is archived or has none left.
 */
function nextTimeOf({ archived, schedule }: Chat, now: number) {
  return archived || schedule === undefined
    ? undefined
    : nextRunTimes(schedule.rule, now, 1)[0];
}

/**
 * The soonest run time of a paused chat, which passes with nothing run and
 * no change to the chat, and may be its schedule's last.
 */
export function nextPausedTime(chats: readonly Chat[]): number | undefined {
  const now = Date.now();
  const times = chats.flatMap((chat) =>
    chat.schedule?.paused ? (nextTimeOf(chat, now) ?? []) : [],
  );
  return times.length === 0 ? undefined : Math.min(...times);
}

/**
 * Whether any of `chats` is scheduled with a run left, paused ones included, and whether any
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
    (chat) =>
      !isUpdateMemoriesChat(chat.id) && nextTimeOf(chat, now) !== undefined,
  );
  return {
    any: scheduled.length > 0,
    here: scheduled.some(({ schedule }) => schedule?.runsOn === here),
  };
}
