const DAY_MS = 24 * 60 * 60 * 1000;

/** "8:00 AM", or "08:00" where the region writes it so, in this computer's own time. */
export function clockTime(at: number, locale: string): string {
  return new Date(at).toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
  });
}

/** The start of `at`'s day, in this computer's own time. */
export function midnight(at: number): number {
  const date = new Date(at);
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
}

/** How many days after `now`'s day `at`'s is, whatever the clocks did between. */
export function daysAhead(at: number, now: number): number {
  return Math.round((midnight(at) - midnight(now)) / DAY_MS);
}

/**
 * A day as people say it from `now`: "Today", "Tomorrow", "Yesterday", the
 * weekday within a week either way ("Thursday"), else the date ("Sun, Jan 3",
 * with the year when it isn't this one). In a sentence the first three are
 * lowercase.
 */
export function dayWords(
  at: number,
  now: number,
  locale: string,
  { inSentence = false }: { inSentence?: boolean } = {},
): string {
  const days = daysAhead(at, now);
  const near = { [-1]: "Yesterday", 0: "Today", 1: "Tomorrow" }[days];
  if (near !== undefined) {
    return inSentence ? near.toLowerCase() : near;
  }
  if (Math.abs(days) < 7) {
    return new Date(at).toLocaleDateString(locale, { weekday: "long" });
  }
  return new Date(at).toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    weekday: "short",
    ...(new Date(at).getFullYear() === new Date(now).getFullYear()
      ? {}
      : { year: "numeric" }),
  });
}

/** "Tomorrow at 8:00 AM", "Thursday at 9:00 AM", "Sun, Jan 3 at 9:00 AM". */
export function runTimeWords(
  at: number,
  now: number,
  locale: string,
  { inSentence = false }: { inSentence?: boolean } = {},
): string {
  return `${dayWords(at, now, locale, { inSentence })} at ${clockTime(at, locale)}`;
}
