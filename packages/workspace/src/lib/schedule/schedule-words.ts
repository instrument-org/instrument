import {
  type RecurrenceRule,
  type ScheduleRule,
  type Weekday,
} from "../../schemas/schedule";
import { overrideKeyOf } from "./run-times";
import { temporal } from "./temporal";

const DAY_NAMES: Record<Weekday, string> = {
  fr: "Friday",
  mo: "Monday",
  sa: "Saturday",
  su: "Sunday",
  th: "Thursday",
  tu: "Tuesday",
  we: "Wednesday",
};

/** Weekdays in Temporal's order, Monday first, so a list reads in week order. */
const WEEK: readonly Weekday[] = ["mo", "tu", "we", "th", "fr", "sa", "su"];

const NTH: Record<number, string> = {
  [-1]: "last",
  1: "first",
  2: "second",
  3: "third",
  4: "fourth",
};

/** "8:00 AM", or "08:00" where `locale` writes it so. */
function clock(hour: number, minute: number, locale: string): string {
  return new Date(Date.UTC(2000, 0, 1, hour, minute)).toLocaleTimeString(
    locale,
    { hour: "numeric", minute: "2-digit", timeZone: "UTC" },
  );
}

/** "Jan 10", or "10 Jan" where `locale` writes it so. */
function monthDay(month: number, day: number, locale: string): string {
  // A leap year, so February 29 is a day in it.
  return new Date(Date.UTC(2000, month - 1, day)).toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

/** "a", "a and b", "a, b and c". */
function list(items: readonly string[]): string {
  return items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items.at(-1) ?? ""}`;
}

function ordinal(n: number): string {
  const tens = n % 100;
  const suffix =
    tens >= 11 && tens <= 13
      ? "th"
      : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th");
  return `${n.toString()}${suffix}`;
}

/** The times of day a rule runs at, from its hours and minutes or the start's. */
function timesOfDay(
  each: RecurrenceRule,
  start: { hour: number; minute: number },
  locale: string,
): string {
  const hours = each.byHour ?? [start.hour];
  const minutes = each.byMinute ?? [start.minute];
  const times = hours
    .toSorted((a, b) => a - b)
    .flatMap((hour) =>
      minutes
        .toSorted((a, b) => a - b)
        .map((minute) => clock(hour, minute, locale)),
    );
  return times.length > 3
    ? `${times.length.toString()} times a day`
    : `at ${list(times)}`;
}

/** The weekdays a rule names, as people say them: "Weekdays", "Mondays and Thursdays". */
function daysWords(days: readonly Weekday[]): string {
  const set = new Set(days);
  if (set.size === 7) {
    return "Every day";
  }
  if (set.size === 5 && !set.has("sa") && !set.has("su")) {
    return "Weekdays";
  }
  if (set.size === 2 && set.has("sa") && set.has("su")) {
    return "Weekends";
  }
  const ordered = WEEK.filter((day) => set.has(day));
  return ordered.length === 1
    ? `Every ${DAY_NAMES[ordered[0] ?? "mo"]}`
    : list(ordered.map((day) => `${DAY_NAMES[day]}s`));
}

/** One repeat rule in words, or nothing for one too unusual to say plainly. */
function ruleWords(
  each: RecurrenceRule,
  start: {
    day: number;
    hour: number;
    minute: number;
    month: number;
    weekday: Weekday;
  },
  locale: string,
): string | undefined {
  const interval = each.interval ?? 1;
  const plainDays = each.byDay?.every((day) => day.nthOfPeriod === undefined);
  if (
    each.byMonth ||
    each.bySetPosition ||
    each.byMonthDay?.some((d) => d < 0)
  ) {
    return undefined;
  }
  switch (each.frequency) {
    case "minutely": {
      return each.byDay || each.byHour || each.byMinute || each.byMonthDay
        ? undefined
        : `Every ${interval.toString()} minutes`;
    }
    case "hourly": {
      if (
        each.byDay ||
        each.byHour ||
        each.byMonthDay ||
        (each.byMinute?.length ?? 1) > 1
      ) {
        return undefined;
      }
      return interval === 1
        ? "Every hour"
        : `Every ${interval.toString()} hours`;
    }
    case "daily": {
      const days =
        each.byDay && plainDays
          ? daysWords(each.byDay.map((d) => d.day))
          : undefined;
      if (each.byMonthDay || (each.byDay && (!plainDays || interval > 1))) {
        return undefined;
      }
      const every =
        interval === 1
          ? (days ?? "Every day")
          : `Every ${interval.toString()} days`;
      return `${every} ${timesOfDay(each, start, locale)}`;
    }
    case "weekly": {
      if (each.byDay && !plainDays) {
        return undefined;
      }
      const days = each.byDay?.map((d) => d.day) ?? [start.weekday];
      const words = daysWords(days);
      if (interval === 1) {
        return `${words} ${timesOfDay(each, start, locale)}`;
      }
      const plural = WEEK.filter((day) => days.includes(day)).map(
        (day) => `${DAY_NAMES[day]}s`,
      );
      const weeks =
        interval === 2
          ? "Every other week"
          : `Every ${interval.toString()} weeks`;
      return `${weeks} on ${list(plural)} ${timesOfDay(each, start, locale)}`;
    }
    case "monthly": {
      const every =
        interval === 1 ? "Monthly" : `Every ${interval.toString()} months`;
      if (each.byDay && each.byMonthDay) {
        return undefined;
      }
      if (each.byDay) {
        const named = each.byDay.map((day) =>
          day.nthOfPeriod !== undefined && NTH[day.nthOfPeriod]
            ? `${NTH[day.nthOfPeriod] ?? ""} ${DAY_NAMES[day.day]}`
            : undefined,
        );
        if (named.some((name) => name === undefined)) {
          return undefined;
        }
        return `${every} on the ${list(named.filter((name) => name !== undefined))} ${timesOfDay(each, start, locale)}`;
      }
      const days = each.byMonthDay ?? [start.day];
      return `${every} on the ${list(days.toSorted((a, b) => a - b).map(ordinal))} ${timesOfDay(each, start, locale)}`;
    }
    case "yearly": {
      if (each.byDay || each.byMonthDay) {
        return undefined;
      }
      const every =
        interval === 1 ? "Every year" : `Every ${interval.toString()} years`;
      return `${every} on ${monthDay(start.month, start.day, locale)} ${timesOfDay(each, start, locale)}`;
    }
  }
}

/** ", 10 times" or ", until Jan 10", for a rule that ends. */
function endWords(each: RecurrenceRule, locale: string): string {
  if (each.count !== undefined) {
    return `, ${each.count.toString()} times`;
  }
  if (each.until !== undefined) {
    const until = temporal().PlainDateTime.from(each.until);
    return `, until ${monthDay(until.month, until.day, locale)}`;
  }
  return "";
}

/**
 * A zone as people name it: by the city of its IANA id, "Chicago time" for
 * `America/Chicago`, or for an id with none (`UTC`, `Etc/GMT+5`) by its
 * short name at `at`, "UTC" or "GMT-5".
 */
function zoneName(timeZone: string, at: number): string {
  const city = timeZone.split("/").at(-1);
  if (timeZone.includes("/") && !timeZone.startsWith("Etc/") && city) {
    return `${city.replaceAll("_", " ")} time`;
  }
  return (
    new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "short" })
      .formatToParts(at)
      .find((part) => part.type === "timeZoneName")?.value ?? timeZone
  );
}

/**
 * The rule's zone, "Chicago time", when its clock at `here.at` differs
 * from the reading computer's; nothing when they agree.
 */
function zoneWords(
  rule: ScheduleRule,
  here: { at: number; timeZone: string } | undefined,
): string {
  if (here === undefined) {
    return "";
  }
  const instant = temporal().Instant.fromEpochMilliseconds(here.at);
  const offsetOf = (timeZone: string) =>
    instant.toZonedDateTimeISO(timeZone).offsetNanoseconds;
  return offsetOf(rule.timeZone) === offsetOf(here.timeZone)
    ? ""
    : zoneName(rule.timeZone, here.at);
}

/** Words and the zone after them: " Chicago time" after a time of day, ", Chicago time" after anything else. */
function withZone(words: string, zone: string): string {
  if (zone === "") {
    return words;
  }
  return /(?:\d|[ap]\.?m\.?|times a day)$/i.test(words)
    ? `${words} ${zone}`
    : `${words}, ${zone}`;
}

/**
 * A schedule's rule as a person would say it, read from the stored rule:
 * "Weekdays at 8:00 AM", "Every Monday at 9:00 AM, until Jan 10",
 * "Once, Dec 13 at 9:00 AM", or, for a list of dates, "On 6 days at 9:00 AM".
 * with times and dates written as `locale` does. A rule too unusual for a
 * short phrase reads "On a custom schedule".
 * Given `here`, the computer reading it (its zone, and the run it reads
 * about), the rule's zone follows the time where its clock differs from
 * that computer's: "Weekdays at 8:00 AM Chicago time".
 */
export function scheduleWords(
  rule: ScheduleRule,
  locale: string,
  here?: { at: number; timeZone: string },
): string {
  const zone = zoneWords(rule, here);
  const T = temporal();
  const first = T.PlainDateTime.from(rule.start);
  const start = {
    day: first.day,
    hour: first.hour,
    minute: first.minute,
    month: first.month,
    weekday: WEEK[first.dayOfWeek - 1] ?? "mo",
  };
  const rules = rule.recurrenceRules ?? [];
  const added = Object.entries(rule.recurrenceOverrides ?? {}).filter(
    ([, override]) => override.excluded !== true,
  );
  if (rules.length === 1 && added.length === 0) {
    const [only] = rules;
    const words = only && ruleWords(only, start, locale);
    return words === undefined || only === undefined
      ? withZone("On a custom schedule", zone)
      : `${withZone(words, zone)}${endWords(only, locale)}`;
  }
  if (rules.length > 0) {
    return withZone("On a custom schedule", zone);
  }
  // The start and the dates added to it: one time, or a list of dates.
  // An override on the start only names it, so each time counts once, and
  // a skipped start counts not at all.
  const skipped = new Set(
    Object.entries(rule.recurrenceOverrides ?? {})
      .filter(([, override]) => override.excluded === true)
      .map(([at]) => T.PlainDateTime.from(at).toString()),
  );
  const kept = [
    ...new Map(
      [rule.start, ...added.map(([at]) => at)].map((at) => {
        const time = T.PlainDateTime.from(at);
        return [time.toString(), time] as const;
      }),
    ).values(),
  ].filter((time) => !skipped.has(time.toString()));
  const times = kept.length > 0 ? kept : [first];
  const at = new Set(
    times.map((time) => clock(time.hour, time.minute, locale)),
  );
  const time = at.size === 1 ? ` at ${[...at][0] ?? ""}` : "";
  const [only] = times;
  if (times.length === 1 && only) {
    return withZone(
      `Once, ${monthDay(only.month, only.day, locale)}${time}`,
      zone,
    );
  }
  return withZone(`On ${times.length.toString()} days${time}`, zone);
}

/**
 * The name a run time has of its own: an override's `title` for that date
 * ("Panthers vs. Tampa Bay"), which the schedule's name stands in for when
 * it has none.
 */
export function runTitle(rule: ScheduleRule, ms: number): string | undefined {
  const T = temporal();
  const key = overrideKeyOf(ms, rule.timeZone);
  // A key may leave its seconds off; read each as the run times do.
  return Object.entries(rule.recurrenceOverrides ?? {}).find(
    ([at]) =>
      T.PlainDateTime.from(at).toString({
        fractionalSecondDigits: 0,
        smallestUnit: "second",
      }) === key,
  )?.[1].title;
}
