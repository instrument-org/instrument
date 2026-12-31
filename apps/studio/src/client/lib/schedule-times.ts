import { displayLocale } from "./display-locale";
import {
  LATE_RUN_MS,
  nextRunTimes,
  type Schedule,
  scheduleWords,
  type SessionMessageDataPart,
} from "@instrument-org/workspace/client";

import {
  clockTime,
  daysAhead,
  dayWords,
  midnight,
  runTimeWords,
} from "@/shared/run-time-words";

/** How many skipped run times a run names before it counts them instead. */
const SKIPPED_NAMED = 3;

/** A rule's next runs after `from`, soonest first: `asked` of them, or every one left. */
type KeptRuns = { asked: number; from: number; runs: readonly number[] };

const keptRuns = new WeakMap<Schedule["rule"], KeptRuns>();

/**
 * `nextRunTimes`, worked out again only once the first of them has passed,
 * the clock was set back, or more are asked for. A changed rule is another object, since the
 * chat list keeps the object of one that did not change. The times are in
 * the rule's own zone, so the computer's changing moves none of them.
 */
export function comingRuns(
  rule: Schedule["rule"],
  now: number,
  count: number,
): readonly number[] {
  let kept = keptRuns.get(rule);
  if (
    !kept ||
    count > kept.asked ||
    now < kept.from ||
    now >= (kept.runs[0] ?? Infinity)
  ) {
    const asked = Math.max(count, kept?.asked ?? 0);
    kept = { asked, from: now, runs: nextRunTimes(rule, now, asked) };
    keptRuns.set(rule, kept);
  }
  return kept.runs.slice(0, count);
}

/**
 * Whether a chat's schedule has a run still to come, paused or not. One with
 * none shows as no schedule at all: no clock, no bar, no row.
 */
export function hasRunLeft(
  schedule: Schedule | undefined,
  now: number,
): schedule is Schedule {
  return schedule !== undefined && comingRuns(schedule.rule, now, 1).length > 0;
}

/**
 * What a schedule does next: when its next run starts, "Last one" when no run
 * comes after it, and the computer it runs on where there are several, or
 * "Paused".
 */
export function waitingCaption({
  computer,
  isLast,
  next,
  now,
  paused,
}: {
  /** The name of the computer it runs on, where the person has more than one. */
  computer?: string | undefined;
  isLast: boolean;
  next: number;
  now: number;
  paused: boolean;
}): string {
  const when = paused
    ? "Paused"
    : isLast
      ? `Last one ${runTimeWords(next, now, displayLocale, { inSentence: true })}`
      : runTimeWords(next, now, displayLocale);
  return computer === undefined ? when : `${when} on ${computer}`;
}

/** When a run that never started was to, in a sentence: "at 8:00 AM" today, "yesterday at 8:00 AM", "Friday at 3:00 PM". */
export function missedAtWords(at: number, now: number): string {
  return daysAhead(at, now) === 0
    ? `at ${clockTime(at, displayLocale)}`
    : runTimeWords(at, now, displayLocale, { inSentence: true });
}

/** When the run under way started, in a line of its own: "Started at 8:00 AM". */
export function startedLine(at: number, now: number): string {
  return `Started ${missedAtWords(at, now)}`;
}

/**
 * What the menu calls skipping the next run: by its day ("Skip Tomorrow"), or
 * by its time too where another run comes that day.
 */
export function skipLabel({
  after,
  next,
  now,
}: {
  /** The run time after the next one, where there is one. */
  after: number | undefined;
  next: number;
  now: number;
}): string {
  return after !== undefined && midnight(after) === midnight(next)
    ? `Skip ${runTimeWords(next, now, displayLocale)}`
    : `Skip ${dayWords(next, now, displayLocale)}`;
}

/**
 * The run times missed, in a sentence: the one, or the first and the last of
 * several, by the clock where they share a day.
 */
function missedTimesWords(
  { first, last }: { first: number; last: number },
  now: number,
): string {
  const day = (at: number) =>
    dayWords(at, now, displayLocale, { inSentence: true });
  return first === last
    ? runTimeWords(first, now, displayLocale, { inSentence: true })
    : midnight(first) === midnight(last)
      ? `${day(first)} from ${clockTime(first, displayLocale)} to ${clockTime(last, displayLocale)}`
      : `${day(first)} to ${day(last)}`;
}

/** What a chat says of the runs missed while the app was closed. */
export function missedTitle(
  missed: { first: number; last: number },
  now: number,
): string {
  return `Didn’t run ${missedTimesWords(missed, now)}`;
}

/** What a chat says of a run that stopped before it finished: "partway" where it had answered or used a tool. */
export function stoppedTitle(
  { last, partway }: { last: number; partway?: boolean },
  now: number,
): string {
  return `Stopped ${partway ? "partway " : ""}${runTimeWords(last, now, displayLocale, { inSentence: true })}`;
}

/** What a chat says of the runs another computer missed, by how many. */
export function missedElsewhereCaption(
  computer: string,
  missed: number,
): string {
  // The words for a computer with no name of its own open the line.
  const name = computer.replace(/^another/, "Another");
  return missed === 1
    ? `${name} missed the last run`
    : `${name} missed the last ${missed.toString()} runs`;
}

/** A run time in a panel row's narrow date column: "8:00 AM" today, "Tomorrow", "Thu", "Dec 24". */
export function shortRunTime(at: number, now: number): string {
  const ahead = daysAhead(at, now);
  if (ahead <= 0) {
    return clockTime(at, displayLocale);
  }
  if (ahead === 1) {
    return "Tomorrow";
  }
  return new Date(at).toLocaleDateString(
    displayLocale,
    ahead < 7 ? { weekday: "short" } : { day: "numeric", month: "short" },
  );
}

/**
 * How often a schedule runs, beside its chat's name in a list: one word
 * where one says it ("Daily", "Weekdays", "Weekly"), else the schedule in
 * words, as its chat has it.
 */
export function howOftenWords(rule: Schedule["rule"]): string {
  const [only, ...others] = rule.recurrenceRules ?? [];
  const isAddedTo = Object.values(rule.recurrenceOverrides ?? {}).some(
    ({ excluded }) => excluded !== true,
  );
  const word =
    only && others.length === 0 && !isAddedTo ? howOftenWord(only) : undefined;
  return word ?? scheduleWords(rule, displayLocale);
}

function howOftenWord(
  each: NonNullable<Schedule["rule"]["recurrenceRules"]>[number],
): string | undefined {
  const isOnceADay =
    (each.byHour?.length ?? 1) === 1 && (each.byMinute?.length ?? 1) === 1;
  if (
    (each.interval ?? 1) !== 1 ||
    each.byMonth ||
    each.bySetPosition ||
    !isOnceADay
  ) {
    return undefined;
  }
  const days = new Set(each.byDay?.map(({ day }) => day));
  switch (each.frequency) {
    case "daily":
    case "weekly": {
      if (each.byMonthDay) {
        return undefined;
      }
      if (days.size === 5 && !days.has("sa") && !days.has("su")) {
        return "Weekdays";
      }
      return days.size === 7 || (days.size === 0 && each.frequency === "daily")
        ? "Daily"
        : days.size <= 1
          ? "Weekly"
          : undefined;
    }
    case "monthly": {
      return days.size + (each.byMonthDay?.length ?? 0) <= 1
        ? "Monthly"
        : undefined;
    }
    case "hourly": {
      return each.byDay || each.byHour || each.byMonthDay
        ? undefined
        : "Hourly";
    }
    case "minutely":
    case "yearly": {
      return undefined;
    }
  }
}

/** "a", "a and b", "a, b and c". */
export function listed(items: readonly string[]): string {
  return items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;
}

/**
 * The line under a run's bubble: "Started by you" for Run Now; for a run
 * that started late, when it was due ("Due at 8:00 AM."); and the run times
 * it skipped ("Skipped Friday."). Nothing for a run on time that skipped
 * none.
 */
export function runCaption(
  data: SessionMessageDataPart.ScheduledRunDataPart,
  ranAt: number,
  now: number,
): string | undefined {
  if (data.by === "person") {
    return "Started by you";
  }
  const said: string[] = [];
  if (data.due !== undefined && ranAt - data.due > LATE_RUN_MS) {
    said.push(
      midnight(data.due) === midnight(ranAt)
        ? `Due at ${clockTime(data.due, displayLocale)}.`
        : `Due ${runTimeWords(data.due, now, displayLocale, { inSentence: true })}.`,
    );
  }
  const skipped = data.skipped ?? [];
  if (skipped.length > SKIPPED_NAMED) {
    said.push(`Skipped ${skipped.length.toString()} runs.`);
  } else if (skipped.length > 0) {
    const named = skipped.map((at) =>
      midnight(at) === midnight(ranAt)
        ? clockTime(at, displayLocale)
        : dayWords(at, now, displayLocale, { inSentence: true }),
    );
    const words = listed([...new Set(named)]);
    said.push(`Skipped ${words}.`);
  }
  return said.length > 0 ? said.join(" ") : undefined;
}
