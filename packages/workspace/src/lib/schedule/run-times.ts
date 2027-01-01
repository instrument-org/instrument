import type { Temporal } from "temporal-polyfill";

import {
  type RecurrenceRule,
  type ScheduleRule,
  type Weekday,
} from "../../schemas/schedule";
import { temporal } from "./temporal";

/** How long after its time a run starts before it counts as late, to its agent and in its bubble. */
export const LATE_RUN_MS: number = 5 * 60 * 1000;

type Frequency = RecurrenceRule["frequency"];

type PlainDateTime = Temporal.PlainDateTime;

/** Weekdays in Temporal's order, Monday first. */
const WEEKDAYS: readonly Weekday[] = ["mo", "tu", "we", "th", "fr", "sa", "su"];

/**
 * How many periods one rule looks through before it gives up: enough for a
 * rule that runs once a minute and matches one minute a day for a year.
 */
const MAX_PERIODS = 600_000;

/**
 * How many years past its last time, or past where it started looking, a rule
 * looks for another: past any wait for a February 29, and a stop for a rule
 * that names a date no year has.
 */
const MAX_WAIT_YEARS = 40;

/**
 * A schedule's run times after `afterMs`, soonest first, as epoch ms: the
 * start, each time a rule makes and each time an override adds, less the
 * times the excluded rules make and the overrides drop. Every time is read
 * in the rule's own zone; a time a clock change skips runs at the time after
 * the gap, and one it repeats runs the first time.
 */
export function* runTimes(
  rule: ScheduleRule,
  afterMs: number,
): Generator<number, void, undefined> {
  const T = temporal();
  const start = T.PlainDateTime.from(rule.start);
  const after = T.Instant.fromEpochMilliseconds(afterMs)
    .toZonedDateTimeISO(rule.timeZone)
    .toPlainDateTime();
  const dropped = new Set<string>();
  const added: PlainDateTime[] = [];
  for (const [at, override] of Object.entries(rule.recurrenceOverrides ?? {})) {
    if (override.excluded === true) {
      dropped.add(keyOf(T.PlainDateTime.from(at)));
    } else {
      added.push(T.PlainDateTime.from(at));
    }
  }
  added.sort((a, b) => T.PlainDateTime.compare(a, b));
  const sources: Iterator<PlainDateTime>[] = [
    [start][Symbol.iterator](),
    added[Symbol.iterator](),
    ...(rule.recurrenceRules ?? []).map((each) =>
      ruleTimes(each, start, after),
    ),
  ];
  const excluding = (rule.excludedRecurrenceRules ?? []).map((each) => ({
    head: undefined as PlainDateTime | undefined,
    times: ruleTimes(each, start, after),
  }));
  const heads = sources.map((source) => source.next());
  let last: PlainDateTime | undefined;
  // A time a clock change skips runs after times that read later than it, so
  // each waits here until no time still to come can be before it.
  const waiting: number[] = [];
  let latest = afterMs;
  function* waitingThrough(ms: number) {
    waiting.sort((a, b) => a - b);
    while ((waiting[0] ?? Number.POSITIVE_INFINITY) <= ms) {
      const next = waiting.shift() ?? latest;
      if (next > latest) {
        latest = next;
        yield next;
      }
    }
  }
  while (true) {
    let soonest = -1;
    for (const [index, head] of heads.entries()) {
      const current = heads[soonest];
      if (
        !head.done &&
        (current === undefined ||
          current.done === true ||
          T.PlainDateTime.compare(head.value, current.value) < 0)
      ) {
        soonest = index;
      }
    }
    const next = heads[soonest];
    if (next === undefined || next.done === true) {
      yield* waitingThrough(Number.MAX_VALUE);
      return;
    }
    const time = next.value;
    heads[soonest] = sources[soonest]?.next() ?? {
      done: true,
      value: undefined,
    };
    if (last !== undefined && T.PlainDateTime.compare(time, last) === 0) {
      continue;
    }
    last = time;
    const runsAt = time.toZonedDateTime(rule.timeZone, {
      disambiguation: "compatible",
    });
    if (
      dropped.has(keyOf(time)) ||
      // A skip names the time shown, which for a time the clock skips is the
      // one after the gap.
      dropped.has(keyOf(runsAt.toPlainDateTime())) ||
      excluding.some((excluded) => excludes(excluded, time))
    ) {
      continue;
    }
    waiting.push(runsAt.epochMilliseconds);
    // Before the gap for a skipped time, and the time itself for any other.
    yield* waitingThrough(
      time.toZonedDateTime(rule.timeZone, { disambiguation: "earlier" })
        .epochMilliseconds,
    );
  }
}

/** The next `count` run times after `afterMs`, soonest first. */
export function nextRunTimes(
  rule: ScheduleRule,
  afterMs: number,
  count: number,
): number[] {
  const times: number[] = [];
  if (count <= 0) {
    return times;
  }
  for (const ms of runTimes(rule, afterMs)) {
    times.push(ms);
    if (times.length >= count) {
      break;
    }
  }
  return times;
}

/** The latest run time after `fromMs` and at or before `toMs`, if any. */
export function lastRunTimeBetween(
  rule: ScheduleRule,
  fromMs: number,
  toMs: number,
): number | undefined {
  let latest: number | undefined;
  for (const ms of runTimes(rule, fromMs)) {
    if (ms > toMs) {
      break;
    }
    latest = ms;
  }
  return latest;
}

/**
 * Whether the schedule stops: every rule ends at a count or a date, so only
 * so many runs are left. The start and the overrides are times of their own
 * and end by themselves.
 */
export function hasEnd(rule: ScheduleRule): boolean {
  return (rule.recurrenceRules ?? []).every(
    (each) => each.count !== undefined || each.until !== undefined,
  );
}

/**
 * The shortest wait between two runs among the next `sample` after
 * `afterMs`, or nothing for a schedule with one run or none left.
 */
export function shortestGapMs(
  rule: ScheduleRule,
  afterMs: number,
  sample: number,
): number | undefined {
  const times = nextRunTimes(rule, afterMs, sample);
  let shortest: number | undefined;
  for (let index = 1; index < times.length; index += 1) {
    const gap = (times[index] ?? 0) - (times[index - 1] ?? 0);
    shortest = shortest === undefined ? gap : Math.min(shortest, gap);
  }
  return shortest;
}

/** An override's key for a time: the same text however its seconds were written. */
export function overrideKeyOf(ms: number, timeZone: string): string {
  const T = temporal();
  return keyOf(
    T.Instant.fromEpochMilliseconds(ms)
      .toZonedDateTimeISO(timeZone)
      .toPlainDateTime(),
  );
}

function keyOf(time: PlainDateTime): string {
  return time.toString({ fractionalSecondDigits: 0, smallestUnit: "second" });
}

/** Whether an excluded rule makes `time`, moving its head forward to it. */
function excludes(
  rule: { head: PlainDateTime | undefined; times: Iterator<PlainDateTime> },
  time: PlainDateTime,
): boolean {
  const T = temporal();
  while (
    rule.head === undefined ||
    T.PlainDateTime.compare(rule.head, time) < 0
  ) {
    const next = rule.times.next();
    if (next.done === true) {
      return false;
    }
    rule.head = next.value;
  }
  return T.PlainDateTime.compare(rule.head, time) === 0;
}

/**
 * The times one rule makes from `start`, soonest first, as RFC 5545 expands
 * an RRULE (which JSCalendar's rule is the JSON of): period by period, each
 * period's days and times from its by-parts, then `bySetPosition` within
 * the period, then the count and the last date. A rule with no count starts
 * looking a period before the one `after` is in.
 */
function* ruleTimes(
  rule: RecurrenceRule,
  start: PlainDateTime,
  after: PlainDateTime,
): Generator<PlainDateTime, void, undefined> {
  const T = temporal();
  const interval = rule.interval ?? 1;
  const first = periodStart(start, rule.frequency);
  const until =
    rule.until === undefined ? undefined : T.PlainDateTime.from(rule.until);
  let made = 0;
  let index = 0;
  let from = T.PlainDateTime.compare(after, start) > 0 ? after : start;
  if (rule.count === undefined && T.PlainDateTime.compare(after, start) > 0) {
    const between = periodsBetween(
      first,
      periodStart(after, rule.frequency),
      rule.frequency,
    );
    index = Math.max(0, Math.floor(between / interval) - 1) * interval;
  }
  for (let looked = 0; looked < MAX_PERIODS; looked += 1, index += interval) {
    const period = addPeriods(first, rule.frequency, index);
    if (
      (until !== undefined && T.PlainDateTime.compare(period, until) > 0) ||
      period.year - from.year > Math.max(MAX_WAIT_YEARS, interval)
    ) {
      return;
    }
    for (const time of periodTimes(rule, period, start)) {
      if (T.PlainDateTime.compare(time, start) < 0) {
        continue;
      }
      if (until !== undefined && T.PlainDateTime.compare(time, until) > 0) {
        return;
      }
      made += 1;
      if (rule.count !== undefined && made > rule.count) {
        return;
      }
      from = time;
      yield time;
    }
  }
}

/** The start of the period a time is in: its year, month, week from Monday, day, hour or minute. */
function periodStart(time: PlainDateTime, frequency: Frequency): PlainDateTime {
  const date = time.toPlainDate();
  switch (frequency) {
    case "yearly":
      return date.with({ day: 1, month: 1 }).toPlainDateTime();
    case "monthly":
      return date.with({ day: 1 }).toPlainDateTime();
    case "weekly":
      return date.subtract({ days: date.dayOfWeek - 1 }).toPlainDateTime();
    case "daily":
      return date.toPlainDateTime();
    case "hourly":
      return time.round({ roundingMode: "floor", smallestUnit: "hour" });
    case "minutely":
      return time.round({ roundingMode: "floor", smallestUnit: "minute" });
  }
}

function addPeriods(
  period: PlainDateTime,
  frequency: Frequency,
  count: number,
): PlainDateTime {
  switch (frequency) {
    case "yearly":
      return period.add({ years: count });
    case "monthly":
      return period.add({ months: count });
    case "weekly":
      return period.add({ weeks: count });
    case "daily":
      return period.add({ days: count });
    case "hourly":
      return period.add({ hours: count });
    case "minutely":
      return period.add({ minutes: count });
  }
}

/** Whole periods from one period's start to another's. */
function periodsBetween(
  from: PlainDateTime,
  to: PlainDateTime,
  frequency: Frequency,
): number {
  switch (frequency) {
    case "yearly":
      return to.year - from.year;
    case "monthly":
      return (to.year - from.year) * 12 + (to.month - from.month);
    case "weekly":
      return Math.floor(from.toPlainDate().until(to.toPlainDate()).days / 7);
    case "daily":
      return from.toPlainDate().until(to.toPlainDate()).days;
    case "hourly":
      return Math.floor(
        from.until(to, { largestUnit: "hour" }).total({ unit: "hour" }),
      );
    case "minutely":
      return Math.floor(
        from.until(to, { largestUnit: "minute" }).total({ unit: "minute" }),
      );
  }
}

/** One period's times, soonest first, `bySetPosition` applied. */
function periodTimes(
  rule: RecurrenceRule,
  period: PlainDateTime,
  start: PlainDateTime,
): PlainDateTime[] {
  const T = temporal();
  const times: PlainDateTime[] = [];
  for (const date of periodDates(rule, period, start)) {
    for (const time of dayTimes(rule, period, start)) {
      times.push(date.toPlainDateTime(time));
    }
  }
  times.sort((a, b) => T.PlainDateTime.compare(a, b));
  const unique = times.filter(
    (time, index) =>
      index === 0 ||
      T.PlainDateTime.compare(time, times[index - 1] as PlainDateTime) !== 0,
  );
  if (rule.bySetPosition === undefined) {
    return unique;
  }
  const picked = rule.bySetPosition.flatMap((position) => {
    const at = position > 0 ? position - 1 : unique.length + position;
    const time = unique[at];
    return time === undefined ? [] : [time];
  });
  picked.sort((a, b) => T.PlainDateTime.compare(a, b));
  return picked.filter(
    (time, index) =>
      index === 0 ||
      T.PlainDateTime.compare(time, picked[index - 1] as PlainDateTime) !== 0,
  );
}

/** The dates of a period the rule's day parts make, or keep. */
function periodDates(
  rule: RecurrenceRule,
  period: PlainDateTime,
  start: PlainDateTime,
): Temporal.PlainDate[] {
  const day = period.toPlainDate();
  switch (rule.frequency) {
    case "yearly":
      return yearDates(rule, day.year, start).filter((date) =>
        keepsDate(rule, date, { month: true }),
      );
    case "monthly": {
      if (!monthKept(rule, day.month)) {
        return [];
      }
      return monthDates(rule, day.year, day.month, start, true);
    }
    case "weekly": {
      const weekdays = rule.byDay?.map((each) => each.day) ?? [
        WEEKDAYS[start.dayOfWeek - 1] as Weekday,
      ];
      return weekdays
        .map((weekday) => day.add({ days: WEEKDAYS.indexOf(weekday) }))
        .filter((date) => monthKept(rule, date.month));
    }
    case "daily":
    case "hourly":
    case "minutely":
      return keepsDate(rule, day, { day: true, month: true, weekday: true })
        ? [day]
        : [];
  }
}

/** A yearly rule's dates in one year. */
function yearDates(
  rule: RecurrenceRule,
  year: number,
  start: PlainDateTime,
): Temporal.PlainDate[] {
  const T = temporal();
  if (rule.byMonth !== undefined) {
    return rule.byMonth.flatMap((month) =>
      monthDates(rule, year, Number(month), start, true),
    );
  }
  if (rule.byMonthDay !== undefined) {
    return Array.from({ length: 12 }, (_, at) =>
      monthDates(rule, year, at + 1, start, true),
    ).flat();
  }
  if (rule.byDay !== undefined) {
    const first = T.PlainDate.from({ day: 1, month: 1, year });
    return nthWeekdays(rule.byDay, first, first.daysInYear);
  }
  // February 29 comes only in a leap year.
  const first = T.PlainDate.from({ day: 1, month: start.month, year });
  return start.day <= first.daysInMonth ? [first.with({ day: start.day })] : [];
}

/**
 * A month's dates by the rule's month days and weekdays, where `expands`:
 * both given keeps the days both name; neither gives the start's day of the
 * month, when there is one in that month.
 */
function monthDates(
  rule: RecurrenceRule,
  year: number,
  month: number,
  start: PlainDateTime,
  expands: boolean,
): Temporal.PlainDate[] {
  const T = temporal();
  const first = T.PlainDate.from({ day: 1, month, year });
  const days = first.daysInMonth;
  const byMonthDay = rule.byMonthDay?.flatMap((n) => {
    const day = n > 0 ? n : days + n + 1;
    return day >= 1 && day <= days ? [first.with({ day })] : [];
  });
  const byDay =
    rule.byDay === undefined ? undefined : nthWeekdays(rule.byDay, first, days);
  if (byMonthDay !== undefined && byDay !== undefined) {
    const named = new Set(byDay.map((date) => date.day));
    return byMonthDay.filter((date) => named.has(date.day));
  }
  if (byMonthDay !== undefined || byDay !== undefined || !expands) {
    return byMonthDay ?? byDay ?? [];
  }
  return start.day <= days ? [first.with({ day: start.day })] : [];
}

/** The dates of a stretch of `length` days from `first` that the weekdays name, each nth or every one. */
function nthWeekdays(
  byDay: NonNullable<RecurrenceRule["byDay"]>,
  first: Temporal.PlainDate,
  length: number,
): Temporal.PlainDate[] {
  const dates: Temporal.PlainDate[] = [];
  for (const { day, nthOfPeriod } of byDay) {
    const offset = (WEEKDAYS.indexOf(day) - (first.dayOfWeek - 1) + 7) % 7;
    const all: Temporal.PlainDate[] = [];
    for (let at = offset; at < length; at += 7) {
      all.push(first.add({ days: at }));
    }
    if (nthOfPeriod === undefined) {
      dates.push(...all);
      continue;
    }
    const date =
      all[nthOfPeriod > 0 ? nthOfPeriod - 1 : all.length + nthOfPeriod];
    if (date !== undefined) {
      dates.push(date);
    }
  }
  return dates.sort((a, b) => temporal().PlainDate.compare(a, b));
}

function monthKept(rule: RecurrenceRule, month: number): boolean {
  return (
    rule.byMonth === undefined || rule.byMonth.includes(String(month) as "1")
  );
}

/** Whether a date passes the rule's day parts that only limit at this frequency. */
function keepsDate(
  rule: RecurrenceRule,
  date: Temporal.PlainDate,
  limits: { day?: boolean; month?: boolean; weekday?: boolean },
): boolean {
  if (limits.month === true && !monthKept(rule, date.month)) {
    return false;
  }
  if (limits.day === true && rule.byMonthDay !== undefined) {
    const fromEnd = date.day - date.daysInMonth - 1;
    if (!rule.byMonthDay.some((n) => n === date.day || n === fromEnd)) {
      return false;
    }
  }
  if (limits.weekday === true && rule.byDay !== undefined) {
    const weekday = WEEKDAYS[date.dayOfWeek - 1];
    if (!rule.byDay.some((each) => each.day === weekday)) {
      return false;
    }
  }
  return true;
}

/**
 * The times of day a rule runs at in one period: its hours and minutes,
 * else the start's, at the start's second. An hourly rule runs in its own
 * hour and a minutely one in its own minute, the hours and minutes named
 * keeping or dropping them.
 */
function dayTimes(
  rule: RecurrenceRule,
  period: PlainDateTime,
  start: PlainDateTime,
): Temporal.PlainTime[] {
  const T = temporal();
  const second = start.second;
  switch (rule.frequency) {
    case "minutely": {
      if (
        (rule.byHour !== undefined && !rule.byHour.includes(period.hour)) ||
        (rule.byMinute !== undefined && !rule.byMinute.includes(period.minute))
      ) {
        return [];
      }
      return [
        T.PlainTime.from({ hour: period.hour, minute: period.minute, second }),
      ];
    }
    case "hourly": {
      if (rule.byHour !== undefined && !rule.byHour.includes(period.hour)) {
        return [];
      }
      return (rule.byMinute ?? [start.minute]).map((minute) =>
        T.PlainTime.from({ hour: period.hour, minute, second }),
      );
    }
    case "daily":
    case "monthly":
    case "weekly":
    case "yearly": {
      return (rule.byHour ?? [start.hour]).flatMap((hour) =>
        (rule.byMinute ?? [start.minute]).map((minute) =>
          T.PlainTime.from({ hour, minute, second }),
        ),
      );
    }
  }
}
