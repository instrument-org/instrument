/**
 * The sessions whose model request is waiting in this app for room on the
 * person's Instrument account, and has not been sent yet.
 *
 * The line is `HostedLimiter`'s (ai-gateway), and what the account may have
 * going is the API's to decide: the plan's limits reach the app in
 * `billing.status().limits` (`billing-status.ts` hands them to the limiter).
 * No number of theirs is repeated here or in what a chat is told, so a change
 * to a plan needs none here.
 */
interface Place {
  since: number;
}

const placesBySession = new Map<string, Set<Place>>();
const listenersBySession = new Map<string, Set<() => void>>();

/** When the session's request joined the line; undefined when it has none there. */
export function inHostedLineSince(sessionId: string): Date | undefined {
  const [first] = placesBySession.get(sessionId) ?? [];
  return first && new Date(first.since);
}

/** Puts a session's request in the line, and returns what takes it out. */
export function joinHostedLine(sessionId: string): () => void {
  const place: Place = { since: Date.now() };
  const places = placesBySession.get(sessionId) ?? new Set();
  places.add(place);
  placesBySession.set(sessionId, places);
  return () => {
    if (!places.delete(place)) {
      return;
    }
    if (places.size === 0 && placesBySession.get(sessionId) === places) {
      placesBySession.delete(sessionId);
    }
    for (const listener of listenersBySession.get(sessionId) ?? []) {
      listener();
    }
  };
}

/** Calls `listener` each time a request of the session's leaves the line. */
export function onLeftHostedLine(
  sessionId: string,
  listener: () => void,
): Disposable {
  const listeners = listenersBySession.get(sessionId) ?? new Set();
  listeners.add(listener);
  listenersBySession.set(sessionId, listeners);
  return {
    [Symbol.dispose]: () => {
      listeners.delete(listener);
      if (
        listeners.size === 0 &&
        listenersBySession.get(sessionId) === listeners
      ) {
        listenersBySession.delete(sessionId);
      }
    },
  };
}
