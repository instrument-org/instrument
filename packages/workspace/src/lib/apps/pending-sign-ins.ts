/** The sign-in each app has under way, from its start until its tokens are kept, by the app's slug. */
const pending = new Map<string, AbortController>();

/** A sign-in under way. */
export interface PendingSignIn {
  /** Aborts once it is over with nothing kept: stopped, replaced by a newer one, or its app turned down or disconnected. */
  over: AbortSignal;
  /** Its tokens are kept, or it failed, so there is nothing left to end. */
  settled(): void;
}

/** Begins an app's sign-in, ending the one it has under way. */
export function beginPendingSignIn(slug: string): PendingSignIn {
  endPendingSignIn(slug);
  const ending = new AbortController();
  pending.set(slug, ending);
  return {
    over: ending.signal,
    settled: () => {
      if (pending.get(slug) === ending) {
        pending.delete(slug);
      }
    },
  };
}

/** Ends the sign-in an app has under way, and answers whether it had one. */
export function endPendingSignIn(slug: string): boolean {
  const ending = pending.get(slug);
  pending.delete(slug);
  ending?.abort();
  return ending !== undefined;
}
