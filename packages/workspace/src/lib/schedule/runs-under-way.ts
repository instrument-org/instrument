import { type ChatId } from "../../schemas/chat-id";
import { type RunUnderWay } from "./scheduler";

/** The run time each chat's scheduled run under way on this computer is for, by its chat. */
const underWay = new Map<ChatId, number | undefined>();

/** Told each time a run begins or is over. */
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of listeners) {
    listener();
  }
}

/** Notes a run under way; answers what notes that it is over. */
export function noteRunUnderWay({ chatId, due }: RunUnderWay): () => void {
  underWay.set(chatId, due);
  changed();
  return () => {
    underWay.delete(chatId);
    changed();
  };
}

/** The scheduled runs under way on this computer. */
export function runsUnderWay(): RunUnderWay[] {
  return [...underWay].map(([chatId, due]) => ({
    chatId,
    ...(due === undefined ? {} : { due }),
  }));
}

/** Whether a scheduled run of the chat is under way on this computer. */
export function isScheduledRunUnderWay(chatId: ChatId): boolean {
  return underWay.has(chatId);
}

/** Calls `listener` each time a run begins or is over; answers the way to stop. */
export function onRunsUnderWayChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
