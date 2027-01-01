import { type ChatId } from "../../schemas/chat-id";
import { type RunUnderWay } from "./scheduler";

/** Each chat's scheduled run under way on this computer, by its chat. */
const underWay = new Map<ChatId, RunUnderWay>();

/** Told each time a run begins or is over, or what waits may have changed. */
const listeners = new Set<() => void>();

/** Tells of a change in the scheduled runs of this computer, those that wait included. */
export function runsChanged(): void {
  for (const listener of listeners) {
    listener();
  }
}

/** Notes a run under way; answers what notes that it is over. */
export function noteRunUnderWay(run: RunUnderWay): () => void {
  const { chatId } = run;
  underWay.set(chatId, run);
  runsChanged();
  return () => {
    underWay.delete(chatId);
    runsChanged();
  };
}

/** The scheduled runs under way on this computer. */
export function runsUnderWay(): RunUnderWay[] {
  return [...underWay.values()];
}

/** Whether a scheduled run of the chat is under way on this computer. */
export function isScheduledRunUnderWay(chatId: ChatId): boolean {
  return underWay.has(chatId);
}

/** Calls `listener` each time a run begins or is over, or what waits may have changed; answers the way to stop. */
export function onRunsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
