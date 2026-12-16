import { keptAtom } from "@/client/lib/kept-state";

/**
 * When memories start counting toward the Memory page's offer to clean them
 * up, in ms since the epoch: the moment the offer was dismissed, or an hour
 * after a clean-up was started, so the memories that chat rewrites don't
 * bring the offer straight back. Kept per computer, like the rest of a
 * window's layout.
 */
export const memoryCleanUpSinceAtom = keptAtom(
  "layout",
  "memory-clean-up-since.v1",
  0,
);
