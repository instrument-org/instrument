import { type BrowserTargetId } from "@instrument-org/workspace/schemas";

/** How many histories are kept; the one kept longest ago goes first. */
const HISTORIES_KEPT = 300;

/**
 * The histories of guests that have gone, or gone on, each for the guest that
 * comes back at `url` under its target. Those of the last launch join them
 * (`keepEarlier`) as the first tab comes back (`saved-histories.ts`).
 */
export function createKeptHistories<History extends { url: string }>() {
  const kept = new Map<BrowserTargetId, History>();
  return {
    /** Every history kept, the one kept longest ago first. */
    all: (): [BrowserTargetId, History][] => [...kept],
    clear: () => {
      kept.clear();
    },
    forget: (targetId: BrowserTargetId) => {
      kept.delete(targetId);
    },
    /** Histories kept before any this launch kept, each under a target nothing is kept for yet. */
    keepEarlier: (histories: readonly [BrowserTargetId, History][]) => {
      const earlier = histories.filter(([targetId]) => !kept.has(targetId));
      const later = [...kept];
      kept.clear();
      for (const [targetId, history] of [...earlier, ...later].slice(
        -HISTORIES_KEPT,
      )) {
        kept.set(targetId, history);
      }
    },
    keep: (targetId: BrowserTargetId, history: History | null) => {
      kept.delete(targetId);
      if (!history) {
        return;
      }
      kept.set(targetId, history);
      const [oldest] = kept.keys();
      if (kept.size > HISTORIES_KEPT && oldest !== undefined) {
        kept.delete(oldest);
      }
    },
    /** What is kept under one target, under another. Whether anything was. */
    move: (from: BrowserTargetId, to: BrowserTargetId) => {
      const history = kept.get(from);
      if (!history) {
        return false;
      }
      kept.delete(from);
      kept.set(to, history);
      return true;
    },
    /**
     * The history of a tab coming back, spent as it is taken. Nothing where
     * the tab comes back at another address than the one it was kept at,
     * which that history does not lead to.
     */
    take: (targetId: BrowserTargetId, url: string | undefined) => {
      const history = kept.get(targetId) ?? null;
      kept.delete(targetId);
      return history?.url === url ? history : null;
    },
  };
}
