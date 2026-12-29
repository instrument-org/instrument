const underWay = new Set<Promise<unknown>>();
/** The saves that failed and are owed another try. */
const owed = new Set<() => unknown>();

/** Counts `write` among those a quit waits for (`writesSettled`), and answers it. */
export function underWayUntilSettled<T>(write: Promise<T>): Promise<T> {
  underWay.add(write);
  const settled = () => {
    underWay.delete(write);
  };
  write.then(settled, settled);
  return write;
}

/**
 * Has a quit try `save` once more, which counts its own write as under way as
 * it is called. The answer takes it back, once the save has landed.
 */
export function owedAtQuit(save: () => unknown): () => void {
  owed.add(save);
  return () => {
    owed.delete(save);
  };
}

/**
 * Settles once every write to a key file or a JSON file of the workspace's
 * has ended, saved or not, those begun meanwhile included, so what was just
 * changed is on disk before the process goes. A save that failed earlier is
 * tried once more here (`owedAtQuit`).
 */
export async function writesSettled(): Promise<void> {
  for (const save of owed) {
    save();
  }
  while (underWay.size > 0) {
    await Promise.allSettled(underWay);
  }
}
