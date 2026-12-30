import { type ConnectionDrop } from "../schemas/connection-drop";

/**
 * When this computer had no network connection, as the app's network status
 * reported it (the system saying there is none and the app's own server not
 * answering), so a call that failed in one can say so. A call that fails
 * while the status still reads online is not tied to a drop, so a site that
 * is down never reads as the computer being offline.
 */

/** Drops remembered, oldest dropped first. */
const MAX_DROPS = 100;

const drops: ConnectionDrop[] = [];

const connectedListeners = new Set<(drop: ConnectionDrop) => void>();

/** Records the app's network status as it changes. */
export function noteConnection(connected: boolean, at = Date.now()): void {
  const last = drops.at(-1);
  const open = last !== undefined && last.end === undefined;
  if (!connected && !open) {
    drops.push({ start: at });
    if (drops.length > MAX_DROPS) {
      drops.shift();
    }
  } else if (connected && open) {
    last.end = at;
    for (const listener of connectedListeners) {
      listener(last);
    }
  }
}

/** Whether this computer has no network connection now, as last reported. */
export function isOffline(): boolean {
  const last = drops.at(-1);
  return last !== undefined && last.end === undefined;
}

/** Calls `listener` with each drop as it ends; answers the unsubscribe. */
export function onConnected(
  listener: (drop: ConnectionDrop) => void,
): () => void {
  connectedListeners.add(listener);
  return () => {
    connectedListeners.delete(listener);
  };
}

/** Forgets every drop, for tests. */
export function resetConnectionDrops(): void {
  drops.length = 0;
}

/** The drops that overlap `from` to `to`, whole, as copies. */
export function dropsBetween(from: number, to: number): ConnectionDrop[] {
  return drops
    .filter((drop) => drop.start <= to && (drop.end ?? Infinity) >= from)
    .map((drop) => ({ ...drop }));
}
