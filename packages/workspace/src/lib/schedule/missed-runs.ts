import ms from "ms";

import { type ScheduleRule } from "../../schemas/schedule";
import { lastRunTimeBetween, nextRunTimes } from "./run-times";

/** The run times a chat missed while the app was closed, by the first and the last of them, in epoch ms. */
export interface MissedRuns {
  first: number;
  last: number;
}

/**
 * How far back of the launch the last missed run is looked for, nearest
 * first, so a frequent schedule left for months stays quick to read.
 */
const LOOK_BACK_MS = [
  ms("1 day"),
  ms("31 days"),
  ms("366 days"),
  Number.POSITIVE_INFINITY,
];

/**
 * The run times that passed after `after`, when the schedule was last set or
 * last ran, and by `launchedAt`, when the app was opened; none when none did.
 */
export function missedRuns({
  after,
  launchedAt,
  rule,
}: {
  after: number;
  launchedAt: number;
  rule: ScheduleRule;
}): MissedRuns | undefined {
  const [first] = nextRunTimes(rule, after, 1);
  if (first === undefined || first > launchedAt) {
    return undefined;
  }
  for (const back of LOOK_BACK_MS) {
    const from = Math.max(first, launchedAt - back);
    const last = lastRunTimeBetween(rule, from, launchedAt);
    if (last !== undefined) {
      return { first, last };
    }
    if (from === first) {
      break;
    }
  }
  return { first, last: first };
}
