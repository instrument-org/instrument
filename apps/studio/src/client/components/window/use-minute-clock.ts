import { useNow } from "@/client/hooks/use-now";

const MINUTE_MS = 60_000;

/**
 * The clock a list reads its "how long ago" and its day heads from, ticking
 * once a minute: one clock for the whole render, so every row is measured from
 * the same moment and the list is re-read on the tick rather than per row.
 */
export function useMinuteClock(): Date {
  return new Date(useNow(MINUTE_MS));
}
