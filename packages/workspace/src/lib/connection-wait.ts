import ms from "ms";

import { type StoreId } from "../schemas/store-id";
import { isOffline, onConnected } from "./connection-drops";

/** The first wait between a turn's tries while the computer reads as offline. */
const FIRST_RETRY_MS = ms("30 seconds");

/**
 * The longest one. Each try writes to the chat, so it stays under the
 * scheduler's `HUNG_MS`, past which a run that writes nothing is stopped, and
 * under how recent a failure the transcript's offline notice shows for
 * (`use-retry-when-online.ts`).
 */
const LONGEST_RETRY_MS = ms("8 minutes");

/** How long a wait goes on before the chat no longer keeps the computer awake. */
const LONG_WAIT_MS = ms("5 minutes");

/**
 * The sessions whose turn waits for the internet to come back, and since
 * when: from the first request that failed offline until the connection is
 * back, a request succeeds, or the turn ends.
 */
const waits = new Map<StoreId.Session, number>();
const listeners = new Set<() => void>();

function tell(): void {
  for (const listener of listeners) {
    listener();
  }
}

onConnected(() => {
  if (waits.size > 0) {
    waits.clear();
    tell();
  }
});

/** Notes that the session's turn waits, or still does after a try, which keeps the time it began. */
export function startConnectionWait(sessionId: StoreId.Session): void {
  if (!isOffline()) {
    return;
  }
  if (!waits.has(sessionId)) {
    waits.set(sessionId, Date.now());
    // The next try after it can be minutes away.
    setTimeout(tell, LONG_WAIT_MS).unref();
  }
  tell();
}

export function endConnectionWait(sessionId: StoreId.Session): void {
  if (waits.delete(sessionId)) {
    tell();
  }
}

/**
 * Calls `listener` as a turn begins to wait, after each of its tries, once
 * it has waited long (`waitsLongForConnection`), and as it stops waiting;
 * answers the way to stop.
 */
export function onConnectionWaitChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** When the session's turn began waiting; undefined when it does not wait. */
export function connectionWaitSince(
  sessionId: StoreId.Session,
): number | undefined {
  return waits.get(sessionId);
}

/** Whether the session's turn has waited so long that nothing is lost by the computer going to sleep. */
export function waitsLongForConnection(sessionId: StoreId.Session): boolean {
  const since = waits.get(sessionId);
  return since !== undefined && Date.now() - since >= LONG_WAIT_MS;
}

/**
 * How long a waiting turn goes before trying its request anyway, since the
 * computer can read as offline while a provider still answers: as long as it
 * has waited already, between `FIRST_RETRY_MS` and `LONGEST_RETRY_MS`.
 */
export function connectionRetryMs(sessionId: StoreId.Session): number {
  const waited = Date.now() - (waits.get(sessionId) ?? Date.now());
  return Math.min(Math.max(waited, FIRST_RETRY_MS), LONGEST_RETRY_MS);
}

/** Settles once the connection is back, or `signal` aborts. */
export function untilConnected(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (!isOffline() || signal.aborted) {
      resolve();
      return;
    }
    const done = () => {
      stop();
      signal.removeEventListener("abort", done);
      resolve();
    };
    const stop = onConnected(done);
    signal.addEventListener("abort", done);
  });
}
