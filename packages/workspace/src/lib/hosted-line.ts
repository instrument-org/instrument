/**
 * The sessions whose model request is waiting in this app for its turn to
 * reach the person's Instrument account, and has not been sent yet or was
 * refused for too many at once or in a minute and will be sent again.
 *
 * The line is the pace every request to our platform shares
 * (`sendAtPlatformPace`, ai-gateway), which knows only what the API last
 * refused. What the account may have going is the API's to decide, and no
 * number of it is repeated in what a chat is told.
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
