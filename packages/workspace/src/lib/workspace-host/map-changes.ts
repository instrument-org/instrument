/**
 * A map as it changes, for a reader in another process that keeps a copy of
 * it: `whole` replaces the reader's copy with `entries`; otherwise each entry
 * is a key's new value, or `null` for a key the map no longer has.
 */
export interface MapChanges<K, V> {
  entries: [K, V | null][];
  whole: boolean;
}

/**
 * The map `read` answers, whole, then what differs from the answer before
 * each time `onChange` calls its listener, until `signal` aborts. What
 * changes while one answer is being read goes out with the next; a change
 * that moved nothing sends nothing.
 */
export async function* mapChanges<K, V>({
  onChange,
  read,
  signal,
}: {
  onChange: (listener: () => void) => () => void;
  read: () => ReadonlyMap<K, V>;
  signal: AbortSignal | undefined;
}): AsyncGenerator<MapChanges<K, V>> {
  /** How many times the map may have changed since the stream began. */
  let changes = 0;
  let wake: (() => void) | undefined;
  const stop = onChange(() => {
    changes += 1;
    wake?.();
  });
  const onAbort = () => wake?.();
  signal?.addEventListener("abort", onAbort);
  try {
    let seen = changes;
    let sent = read();
    yield { entries: [...sent], whole: true };
    while (signal?.aborted !== true) {
      if (changes === seen) {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = undefined;
        continue;
      }
      seen = changes;
      const before = sent;
      sent = read();
      const entries: [K, V | null][] = [
        ...[...sent].filter(([key, value]) => before.get(key) !== value),
        ...[...before.keys()]
          .filter((key) => !sent.has(key))
          .map((key): [K, null] => [key, null]),
      ];
      if (entries.length > 0) {
        yield { entries, whole: false };
      }
    }
  } finally {
    stop();
    signal?.removeEventListener("abort", onAbort);
  }
}

/** Brings `copy`, a reader's copy of a map, up to date with `changes`. */
export function applyMapChanges<K, V>(
  copy: Map<K, V>,
  { entries, whole }: MapChanges<K, V>,
): void {
  if (whole) {
    copy.clear();
  }
  for (const [key, value] of entries) {
    if (value === null) {
      copy.delete(key);
    } else {
      copy.set(key, value);
    }
  }
}
