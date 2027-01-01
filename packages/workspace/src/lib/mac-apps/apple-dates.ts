import { ToolRefusal } from "./tool";

/** Seconds from 1970 to 2001-01-01, where Apple's dates start. */
export const APPLE_EPOCH = 978_307_200;

/** A date as `2026-10-29T14:00:00-05:00`, in this Mac's time zone. */
export function isoWithOffset(date: Date): string {
  const two = (n: number) => String(Math.abs(n)).padStart(2, "0");
  const offset = -date.getTimezoneOffset();
  const sign = offset < 0 ? "-" : "+";
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}${sign}${two(Math.trunc(offset / 60))}:${two(offset % 60)}`;
}

/** A date on its own, `2026-10-06`, as its year, month and day. */
const BARE_DAY = /^(\d{4})-(\d\d)-(\d\d)$/;

/** An agent's date, `2026-10-06` as local midnight or a full ISO time, as whole seconds since 2001. */
export function appleSeconds(text: string, name: string): number {
  const day = BARE_DAY.exec(text);
  // A year or a month alone would read as the first moment of it, in UTC.
  const date = day
    ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]))
    : new Date(/^\d{4}(?:-\d\d)?$/.test(text) ? NaN : text);
  if (Number.isNaN(date.getTime())) {
    throw new ToolRefusal(
      `${name} is a date, as 2026-10-06 or 2026-10-06T14:30.`,
    );
  }
  return Math.round(date.getTime() / 1000 - APPLE_EPOCH);
}

/** The day after a bare date, so a last day given is included whole, or the time itself, as seconds since 2001. */
function appleSecondsThrough(text: string, name: string): number {
  const day = BARE_DAY.exec(text);
  if (day === null) {
    return appleSeconds(text, name);
  }
  const next = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]) + 1);
  return next.getTime() / 1000 - APPLE_EPOCH;
}

/**
 * The bounds an agent's `from` and `to` set, in seconds since 2001, the last
 * day included. Bounds nothing can fall between are refused, since an empty
 * answer would read as there being nothing.
 */
export function appleRange({ from, to }: { from?: string; to?: string }): {
  from: number;
  to: number;
} {
  const range = {
    from: from === undefined ? -Infinity : appleSeconds(from, "from"),
    to: to === undefined ? Infinity : appleSecondsThrough(to, "to"),
  };
  refuseEmptyRange(range, { from: "from", to: "to" });
  return range;
}

/** Refuses a range that ends at its start or before it, by the names its bounds were given under. */
export function refuseEmptyRange(
  { from, to }: { from: number; to: number },
  names: { from: string; to: string },
) {
  if (to <= from) {
    throw new ToolRefusal(
      `${names.to} is not after ${names.from}, so nothing can fall between them.`,
    );
  }
}
