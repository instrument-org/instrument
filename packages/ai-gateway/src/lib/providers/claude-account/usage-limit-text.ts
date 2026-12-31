/**
 * Claude Code's words for a spent plan: "You've hit your weekly limit ·
 * resets 11am (UTC)", "You've hit your session limit · resets Dec 20, 3:30pm
 * (Europe/London)". What it says when the `rate_limit_event` that should
 * carry the same news never came (anthropics/claude-code#103820) or named
 * another window (#115892).
 */
const USAGE_LIMIT_TEXT =
  // oxlint-disable-next-line studio/no-word-matching -- Claude Code's own failure text; its `api_error` code is read first, and this is all a failure carries when that and the rejected report are missing
  /You[’']ve hit your (?:[\w-]+ )*limit · resets ([^\n]+)/;

/** Claude Code's `rateLimitType` for each limit its failure text names. */
const LIMIT_NAMED: Record<string, string | undefined> = {
  opus: "seven_day_opus",
  session: "five_hour",
  sonnet: "seven_day_sonnet",
  weekly: "seven_day",
};

/**
 * Which limit a spent plan's failure is about, as Claude Code's
 * `rateLimitType` names it: the one its text names, or `reported` where the
 * text says only "limit" or "usage limit". Undefined where the text names one
 * this does not know, which a report about another limit must not stand in for.
 */
export function usageLimitOf(text: string, reported: string | undefined) {
  // oxlint-disable-next-line studio/no-word-matching -- Claude Code's own failure text, which names the limit when its report is missing or about another one
  const named = /You[’']ve hit your ([\w-]+) limit/i
    .exec(text)?.[1]
    ?.toLowerCase();
  return named === undefined || named === "usage"
    ? reported
    : LIMIT_NAMED[named];
}

/** Whether Claude Code's failure text says the plan is spent. */
export function isUsageLimitText(text: string) {
  return USAGE_LIMIT_TEXT.test(text);
}

const RESET_TIME =
  /^(?:(?<month>[A-Z][a-z]{2})\w* (?<day>\d{1,2}),? (?:at )?)?(?<hour>\d{1,2})(?::(?<minute>\d{2}))?\s*(?<half>am|pm)(?:\s*\((?<zone>[^)]+)\))?/i;

const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When the limit Claude Code's failure text names resets, in seconds since
 * the epoch, read as the next such moment after `now`: the text gives a wall
 * time in a time zone, with a date only when it is not today. The time zone
 * is this computer's where the text names none, since Claude Code ran here.
 */
export function usageLimitTextResetsAt(text: string, now: Date) {
  const reset = USAGE_LIMIT_TEXT.exec(text)?.[1];
  const groups = reset ? RESET_TIME.exec(reset.trim())?.groups : undefined;
  if (!groups) {
    return undefined;
  }
  const { day, half, hour, minute, month, zone } = groups;
  const hours = (Number(hour) % 12) + (half?.toLowerCase() === "pm" ? 12 : 0);
  const minutes = Number(minute ?? 0);
  const timeZone =
    zone?.trim() ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    const today = wallDate(now.getTime(), timeZone);
    const monthIndex = month
      ? MONTHS.indexOf(month.slice(0, 3).toLowerCase())
      : -1;
    let at: number;
    if (month && day && monthIndex >= 0) {
      at = zonedTime(
        today.year,
        monthIndex,
        Number(day),
        hours,
        minutes,
        timeZone,
      );
      // A date that has passed this year is next year's.
      if (at < now.getTime() - DAY_MS) {
        at = zonedTime(
          today.year + 1,
          monthIndex,
          Number(day),
          hours,
          minutes,
          timeZone,
        );
      }
    } else {
      at = zonedTime(
        today.year,
        today.month,
        today.day,
        hours,
        minutes,
        timeZone,
      );
      if (at <= now.getTime()) {
        at = zonedTime(
          today.year,
          today.month,
          today.day + 1,
          hours,
          minutes,
          timeZone,
        );
      }
    }
    return Math.floor(at / 1000);
  } catch {
    // A time zone this computer's Intl does not know.
    return undefined;
  }
}

/** The calendar date and wall time at `time` in `timeZone`. */
function wallDate(time: number, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      day: "numeric",
      hour: "numeric",
      hourCycle: "h23",
      minute: "numeric",
      month: "numeric",
      second: "numeric",
      timeZone,
      year: "numeric",
    })
      .formatToParts(new Date(time))
      .map((part) => [part.type, Number(part.value)]),
  );
  return {
    day: parts.day ?? 1,
    hour: parts.hour ?? 0,
    minute: parts.minute ?? 0,
    month: (parts.month ?? 1) - 1,
    second: parts.second ?? 0,
    year: parts.year ?? 1970,
  };
}

/** `timeZone`'s offset from UTC at `time`, in milliseconds. */
function offsetAt(time: number, timeZone: string) {
  const wall = wallDate(time, timeZone);
  return (
    Date.UTC(
      wall.year,
      wall.month,
      wall.day,
      wall.hour,
      wall.minute,
      wall.second,
    ) -
    Math.floor(time / 1000) * 1000
  );
}

/** The moment a wall time in `timeZone` names. */
function zonedTime(
  year: number,
  month: number,
  day: number,
  hours: number,
  minutes: number,
  timeZone: string,
) {
  const asUTC = Date.UTC(year, month, day, hours, minutes);
  const first = asUTC - offsetAt(asUTC, timeZone);
  // Again from the first guess, in case it crossed a change of offset.
  return asUTC - offsetAt(first, timeZone);
}
