/**
 * Percent of one core a page's renderer has to average over a whole read to
 * count as busy. A page stuck in a loop on its main thread reads 95 to 100;
 * a heavy page loading, a burst of script or a minute of scrolling averages
 * far under this over a minute, and a page left alone reads a few percent.
 */
export const BUSY_PERCENT = 80;

/**
 * Consecutive busy reads before a page is marked. Each read covers about a
 * minute, so a page is marked only after two minutes running at
 * `BUSY_PERCENT` or more, never for a spike.
 */
export const BUSY_READS = 2;

/** One process as one read sees it. */
export interface ProcessRead {
  /**
   * The process's CPU time since it started, in seconds (Electron's
   * `cumulativeCPUUsage`), which gives its use over the whole time since
   * the last read whoever else read the metrics in between.
   */
  cpuSeconds: number | undefined;
  /** Electron's `percentCPUUsage`: since the last read of the metrics by anyone, which may be moments ago. Used only where `cpuSeconds` is missing. */
  percent: number;
  pid: number;
}

/**
 * Which pages run busy, read by read, apart from Electron. A page is named by
 * a number its caller chooses (its contents' id) and is told by the process
 * that draws it. Only a process drawing one page counts for it: Chromium can
 * draw several pages of a site in one renderer, and its CPU then belongs to
 * them together, with no telling which one is busy.
 */
export function createBusyPageWatch() {
  const lastOf = new Map<number, { at: number; cpuSeconds: number }>();
  const streakOf = new Map<number, number>();

  const percentOf = (process: ProcessRead, at: number) => {
    if (process.cpuSeconds === undefined) {
      return process.percent;
    }
    const last = lastOf.get(process.pid);
    lastOf.set(process.pid, { at, cpuSeconds: process.cpuSeconds });
    // A process new to the reads has nothing to measure against yet.
    if (!last || at <= last.at) {
      return 0;
    }
    return (
      ((process.cpuSeconds - last.cpuSeconds) / ((at - last.at) / 1000)) * 100
    );
  };

  return {
    /**
     * Takes one read: every process, and the pages each draws. Returns the
     * pages busy as of this read.
     */
    observe(
      processes: readonly ProcessRead[],
      pagesOf: ReadonlyMap<number, readonly number[]>,
      at: number,
    ): Set<number> {
      const seen = new Set<number>();
      const streaks = new Map<number, number>();
      for (const process of processes) {
        seen.add(process.pid);
        const percent = percentOf(process, at);
        const pages = pagesOf.get(process.pid) ?? [];
        const [page] = pages;
        if (pages.length !== 1 || page === undefined) {
          continue;
        }
        streaks.set(
          page,
          percent >= BUSY_PERCENT ? (streakOf.get(page) ?? 0) + 1 : 0,
        );
      }
      for (const pid of lastOf.keys()) {
        if (!seen.has(pid)) {
          lastOf.delete(pid);
        }
      }
      // A page asleep, gone, or sharing its process starts over.
      streakOf.clear();
      const busy = new Set<number>();
      for (const [page, streak] of streaks) {
        streakOf.set(page, streak);
        if (streak >= BUSY_READS) {
          busy.add(page);
        }
      }
      return busy;
    },
    /** Starts a page over, as a new document does. */
    forget(page: number) {
      streakOf.delete(page);
    },
  };
}
