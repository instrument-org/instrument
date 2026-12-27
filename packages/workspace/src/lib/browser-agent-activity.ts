import { publisher } from "../rpc/publisher";
import { type BrowserTargetId } from "../types";

/** How many guests' last activity is kept; the oldest go first past it. */
const KEPT = 256;

/** When each guest last had an agent's command, oldest first. */
const lastAt = new Map<BrowserTargetId, number>();

/** Told of each command as it is noted, in this process. */
const listeners = new Set<(targetId: BrowserTargetId) => void>();

/** Calls `listener` with the guest each time an agent sends one a command; returns the way to stop. */
export function onBrowserAgentActivity(
  listener: (targetId: BrowserTargetId) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** When an agent last worked in a guest, in ms, or nothing when none has since launch. */
export function lastBrowserAgentActivity(
  targetId: BrowserTargetId,
): number | undefined {
  return lastAt.get(targetId);
}

/** The guests an agent has worked in since launch, of the last `KEPT`. */
export function browserAgentActivityTargets(): BrowserTargetId[] {
  return [...lastAt.keys()];
}

/**
 * An agent sent a guest a command, or opened it: told to everyone listening,
 * and kept, so a listener that starts afterwards (a tile drawn once the tab
 * already exists) knows how long ago it was.
 */
export function noteBrowserAgentActivity(targetId: BrowserTargetId): void {
  keepBrowserAgentActivity(targetId, Date.now());
  publisher.publish("browser.agentActivity", { targetId });
  for (const listener of listeners) {
    listener(targetId);
  }
}

/** Keeps that an agent worked in a guest at `at`, where it is not known to have since. */
export function keepBrowserAgentActivity(
  targetId: BrowserTargetId,
  at: number,
): void {
  if (at < (lastAt.get(targetId) ?? 0)) {
    return;
  }
  lastAt.delete(targetId);
  lastAt.set(targetId, at);
  for (const oldest of lastAt.keys()) {
    if (lastAt.size <= KEPT) {
      break;
    }
    lastAt.delete(oldest);
  }
}
