import { type BrowserTargetId } from "@instrument-org/workspace/electron";

/** How many pages' last work is kept; the ones worked in longest ago go first past it. */
const KEPT = 256;

/** When an agent last worked in each page, longest ago first. */
const workedAt = new Map<BrowserTargetId, number>();

const listeners = new Set<(targetId: BrowserTargetId) => void>();

/** Calls `listener` with a page each time an agent works in it (`noteAgentWork`); answers what stops it. */
export function onAgentWork(
  listener: (targetId: BrowserTargetId) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Notes that an agent works in a page now: a command it sends the page
 * (`isPageWork`), before the page has it, or a page it opens. Main's own,
 * since every command an agent sends goes through it, so it stands whatever
 * becomes of the workspace's host process.
 */
export function noteAgentWork(targetId: BrowserTargetId): void {
  workedAt.delete(targetId);
  workedAt.set(targetId, Date.now());
  for (const oldest of workedAt.keys()) {
    if (workedAt.size <= KEPT) {
      break;
    }
    workedAt.delete(oldest);
  }
  for (const listener of listeners) {
    listener(targetId);
  }
}

/** When an agent last worked in a page, in ms, or nothing when none has since launch. */
export function lastAgentWork(targetId: BrowserTargetId): number | undefined {
  return workedAt.get(targetId);
}
