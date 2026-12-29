import { displayLocale } from "@/client/lib/display-locale";
import { isWindows } from "@/client/lib/utils";

// Two decimals under 10, one under 100, none above: `4.62 MB`, `46.2 MB`, `462 MB`.
const SIZE_FORMATS = [2, 1, 0].map(
  (digits) =>
    new Intl.NumberFormat(displayLocale, { maximumFractionDigits: digits }),
);
/**
 * A size the way the system's file manager writes it: File Explorer counts a
 * kilobyte as 1024 bytes, and the Finder and GNOME's Files as 1000, so a disk
 * reads the same here as there.
 */
export function formatByteSize(size: number): string;
export function formatByteSize(size: number | undefined): null | string;
export function formatByteSize(size: number | undefined) {
  if (size === undefined) return null;
  const step = isWindows() ? 1024 : 1000;
  if (size < step) return `${size.toLocaleString(displayLocale)} bytes`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = size / step;
  let index = 0;
  while (value >= 1000 && index < units.length - 1) {
    value /= step;
    index += 1;
  }
  const format = SIZE_FORMATS[value >= 100 ? 2 : value >= 10 ? 1 : 0];
  return `${format?.format(value) ?? String(value)} ${units[index] ?? ""}`;
}
// The decimals the Finder's status bar gives a disk's free space in each
// unit: none for kilobytes, one for megabytes, two from gigabytes up.
const FREE_SPACE_FORMATS = [0, 1, 2, 2].map(
  (digits) =>
    new Intl.NumberFormat(displayLocale, { maximumFractionDigits: digits }),
);
/**
 * A disk's free space the way the Finder's status bar writes it, "38.55 GB",
 * in the region's own digits and counting a kilobyte as `formatByteSize` does.
 */
export function formatFreeSpace(size: number) {
  const step = isWindows() ? 1024 : 1000;
  if (size < step) return `${size} bytes`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = size / step;
  let index = 0;
  while (value >= 1000 && index < units.length - 1) {
    value /= step;
    index += 1;
  }
  return `${FREE_SPACE_FORMATS[index]?.format(value) ?? String(value)} ${units[index] ?? ""}`;
}
// Made once: `toLocaleDateString` with options builds a formatter per call,
// which a list of dates redrawn on every arrow press cannot afford.
const DAY_FORMAT = new Intl.DateTimeFormat(displayLocale, {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const TIME_FORMAT = new Intl.DateTimeFormat(displayLocale, {
  hour: "numeric",
  minute: "2-digit",
});
// The region's own short forms, `10/24/26` and `10/24/26, 11:11 AM`.
const NUMERIC_DAY_FORMAT = new Intl.DateTimeFormat(displayLocale, {
  dateStyle: "short",
});
const NUMERIC_DAY_AND_TIME_FORMAT = new Intl.DateTimeFormat(displayLocale, {
  dateStyle: "short",
  timeStyle: "short",
});
/** A time as the Information table says it: `Oct 24, 2026 at 11:11 AM`. */
export function formatTimestamp(value: string | undefined) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `${DAY_FORMAT.format(date)} at ${TIME_FORMAT.format(date)}`;
}
/**
 * A time written the three ways the Finder's preview writes one as its pane
 * narrows, fullest first: `Oct 24, 2026 at 11:11 AM`, `10/24/26, 11:11 AM`,
 * `10/24/26`. For a place that draws the fullest its width has room for.
 */
export function timestampForms(value: string | undefined) {
  const full = formatTimestamp(value);
  if (!value || !full) return null;
  const date = new Date(value);
  return [
    full,
    NUMERIC_DAY_AND_TIME_FORMAT.format(date),
    NUMERIC_DAY_FORMAT.format(date),
  ];
}
function calendarDayKey(date: Date) {
  return date.getFullYear() * 10_000 + date.getMonth() * 100 + date.getDate();
}
// A date the way the Finder's list writes one: today and yesterday by name.
export function formatListDate(value: string | undefined) {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "--";
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const day =
    calendarDayKey(date) === calendarDayKey(today)
      ? "Today"
      : calendarDayKey(date) === calendarDayKey(yesterday)
        ? "Yesterday"
        : null;
  if (!day) return formatTimestamp(value) ?? "--";
  return `${day} at ${TIME_FORMAT.format(date)}`;
}
/**
 * The days a set of timestamps falls on, as one span: `Sep 10 – 22, 2026`,
 * or the one day when they share it. Null when none of them says.
 */
export function formatDateSpan(values: Array<string | undefined>) {
  return dateSpanForms(values)?.[0] ?? null;
}
/**
 * That span, then the same in numbers, `9/10/26 – 9/22/26`, which is the
 * shorter of the two when the span crosses a month or a year.
 */
export function dateSpanForms(values: Array<string | undefined>) {
  const times = values.flatMap((value) => {
    const time = value ? new Date(value).getTime() : Number.NaN;
    return Number.isNaN(time) ? [] : [time];
  });
  if (times.length === 0) return null;
  const first = Math.min(...times);
  const last = Math.max(...times);
  return [
    DAY_FORMAT.formatRange(first, last),
    NUMERIC_DAY_FORMAT.formatRange(first, last),
  ];
}
