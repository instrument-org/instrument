import ms from "ms";

import { type ScheduleRule } from "../../schemas/schedule";
import { lastRunTimeBetween, nextRunTimes, runTimes } from "./run-times";

/** The run times a chat missed while the app was closed, by the first and the last of them, in epoch ms. */
export interface MissedRuns {
  first: number;
  last: number;
}

/** A stretch of time, in epoch ms. */
export interface TimeSpan {
  from: number;
  to: number;
}

/** What is left of the time from `from` to `to` outside `spans`, oldest first as they are. */
function* outside(
  spans: readonly TimeSpan[],
  { from, to }: TimeSpan,
): Generator<TimeSpan, void, undefined> {
  let at = from;
  for (const span of spans) {
    if (span.from > at) {
      yield { from: at, to: Math.min(span.from, to) };
    }
    at = Math.max(at, span.to);
    if (at >= to) {
      return;
    }
  }
  yield { from: at, to };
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
 * last ran, and by `launchedAt`, when the app was opened, but for those in
 * `archivedSpans`, when the chat was archived; none when none did.
 */
export function missedRuns({
  after,
  archivedSpans = [],
  launchedAt,
  rule,
}: {
  after: number;
  archivedSpans?: readonly TimeSpan[];
  launchedAt: number;
  rule: ScheduleRule;
}): MissedRuns | undefined {
  let missed: MissedRuns | undefined;
  for (const span of outside(archivedSpans, { from: after, to: launchedAt })) {
    const runs = runsWithin(rule, span);
    if (runs) {
      missed = { first: missed?.first ?? runs.first, last: runs.last };
    }
  }
  return missed;
}

/** The first and the last run time after `from` and by `to`, if any. */
function runsWithin(
  rule: ScheduleRule,
  { from: after, to }: TimeSpan,
): MissedRuns | undefined {
  const [first] = nextRunTimes(rule, after, 1);
  if (first === undefined || first > to) {
    return undefined;
  }
  for (const back of LOOK_BACK_MS) {
    const from = Math.max(first, to - back);
    const last = lastRunTimeBetween(rule, from, to);
    if (last !== undefined) {
      return { first, last };
    }
    if (from === first) {
      break;
    }
  }
  return { first, last: first };
}

/**
 * How long after a run time another computer has to start the run, and the
 * start to reach this one through the folder's sync, before it counts as
 * missed.
 */
export const LATE_AFTER_MS = ms("15 minutes");

/** The most missed runs counted, so a frequent schedule left for months stays quick to read. */
const MOST_COUNTED = 99;

/**
 * The run times that passed with no run after `after`, when the schedule was
 * last set or last ran, by the records of a chat another computer runs, and
 * how many they are, but for those in `archivedSpans`, when the chat was
 * archived; none when none did.
 */
export function missedElsewhere({
  after,
  archivedSpans = [],
  now,
  rule,
}: {
  after: number;
  archivedSpans?: readonly TimeSpan[];
  now: number;
  rule: ScheduleRule;
}): (MissedRuns & { missed: number }) | undefined {
  const times: number[] = [];
  const passed = { from: after, to: now - LATE_AFTER_MS };
  for (const { from, to } of outside(archivedSpans, passed)) {
    for (const time of runTimes(rule, from)) {
      if (time > to || times.length === MOST_COUNTED) {
        break;
      }
      times.push(time);
    }
  }
  const [first] = times;
  const last = times.at(-1);
  return first === undefined || last === undefined
    ? undefined
    : { first, last, missed: times.length };
}
