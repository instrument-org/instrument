const underWay = new Set<Promise<unknown>>();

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
 * Settles once every write to a key file or a JSON file of the workspace's
 * has ended, saved or not, those begun meanwhile included, so what was just
 * changed is on disk before the process goes.
 */
export async function writesSettled(): Promise<void> {
  while (underWay.size > 0) {
    await Promise.allSettled(underWay);
  }
}
