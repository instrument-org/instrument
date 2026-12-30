/**
 * A value one process keeps and another reads synchronously: sent whole
 * once, then in parts as it changes, so a read never waits on a call
 * across processes (`workspace-host/main-state`).
 */
export interface Snapshot<T extends object> {
  /** The value as last sent; throws before it was sent whole. */
  current(): T;
  /** Replaces the value whole. */
  set(value: T): void;
  /** Tells `listener` the value each time it changes; answers the unsubscribe. */
  subscribe(listener: (value: T) => void): () => void;
  /** Replaces the fields `patch` names, each whole; throws before the value was sent whole. */
  update(patch: Partial<T>): void;
}

/** A snapshot of nothing yet, named in the error a read before its first value throws. */
export function createSnapshot<T extends object>(name: string): Snapshot<T> {
  let value: T | undefined;
  const listeners = new Set<(value: T) => void>();
  const sent = (): T => {
    if (value === undefined) {
      throw new Error(`${name} was read before it was sent`);
    }
    return value;
  };
  const replace = (next: T) => {
    value = next;
    for (const listener of listeners) {
      listener(next);
    }
  };
  return {
    current: sent,
    set: replace,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    update: (patch) => {
      replace({ ...sent(), ...patch });
    },
  };
}
