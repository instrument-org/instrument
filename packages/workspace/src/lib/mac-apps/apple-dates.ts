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
  const date = day
    ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]))
    : new Date(text);
  if (Number.isNaN(date.getTime())) {
    throw new ToolRefusal(
      `${name} is a date, as 2026-10-06 or 2026-10-06T14:30.`,
    );
  }
  return Math.round(date.getTime() / 1000 - APPLE_EPOCH);
}

/** The day after a bare date, so a last day given is included whole, or the time itself, as seconds since 2001. */
export function appleSecondsThrough(text: string, name: string): number {
  const day = BARE_DAY.exec(text);
  if (day === null) {
    return appleSeconds(text, name);
  }
  const next = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]) + 1);
  return next.getTime() / 1000 - APPLE_EPOCH;
}
