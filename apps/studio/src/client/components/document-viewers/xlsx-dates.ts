/** Dates as a workbook has them: days since the start of 1900, or of 1904 in one an old Mac Excel made. */

const DAY = 86_400_000;
/** Excel's day 0 for days after February 1900, whose 29th it counts though there was none. */
const EPOCH = Date.UTC(1899, 11, 30);
const DAYS_TO_1904 = 1462;

export type CalendarDate = { day: number; month: number; year: number };

/** The day number for a date, or undefined for one that isn't on the calendar, or is too early for a workbook to have. */
export function dateSerial(
  { day, month, year }: CalendarDate,
  is1904: boolean,
) {
  const time = Date.UTC(year, month - 1, day);
  const read = new Date(time);
  if (
    year < (is1904 ? 1904 : 1900) ||
    year > 9999 ||
    read.getUTCMonth() !== month - 1 ||
    read.getUTCDate() !== day
  ) {
    return undefined;
  }
  const serial = (time - EPOCH) / DAY;
  return is1904
    ? serial - DAYS_TO_1904
    : // Before March 1900 Excel is a day behind for its February 29th.
      serial <= 60
      ? serial - 1
      : serial;
}

export function serialDate(serial: number, is1904: boolean): CalendarDate {
  const whole = Math.floor(serial);
  const days = is1904 ? whole + DAYS_TO_1904 : whole < 60 ? whole + 1 : whole;
  const date = new Date(EPOCH + days * DAY);
  return {
    day: date.getUTCDate(),
    month: date.getUTCMonth() + 1,
    year: date.getUTCFullYear(),
  };
}

/** The date `months` on, or the last day of that month where it has no such day. */
export function addMonths(
  { day, month, year }: CalendarDate,
  months: number,
): CalendarDate {
  const at = year * 12 + month - 1 + months;
  const next = { month: (at % 12) + 1, year: Math.floor(at / 12) };
  const last = new Date(Date.UTC(next.year, next.month, 0)).getUTCDate();
  return { day: Math.min(day, last), ...next };
}
