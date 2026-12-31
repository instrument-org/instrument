/**
 * What a typed or pasted entry puts in a cell, as Excel reads it: a number
 * from `1,250`, `5%`, `$40` or a date, with the format it was written in, a
 * formula, or text.
 */
import { type CalendarDate, dateSerial, serialDate } from "./xlsx-dates";
import { MONTHS } from "./xlsx-fill";
import {
  completedFormula,
  namesOnlyFunctions,
  typedFormula,
  withoutSheets,
} from "./xlsx-formulas";
import { type SheetsEngine } from "./xlsx-save";

export type CellEntry = {
  formula?: string;
  /** The number format it was written in, for a cell that has none. */
  format?: string;
  /** Whether it is meant as a formula and can't be read as one, so it is text. */
  isBrokenFormula?: boolean;
  value?: boolean | null | number | string;
};

export type EntryRules = {
  engine: SheetsEngine;
  /** The cell's number format. */
  format: string;
  is1904: boolean;
  isTyped: boolean;
  /** The locale whose order days and months are read in. */
  locale: string;
  now?: Date;
};

export const isGeneral = (format: string) => format.toLowerCase() === "general";
const isPercent = (format: string) =>
  format.replaceAll(/"[^"]*"|\\./g, "").includes("%");

export function readEntry(entry: string, rules: EntryRules): CellEntry {
  const { engine, format, isTyped } = rules;
  if (entry === "") {
    return { value: null };
  }
  if (isTyped && entry.startsWith("'")) {
    return { value: entry.slice(1) };
  }
  if (format === "@") {
    return { value: entry };
  }
  const written = entry.trim();
  if (/^=./.test(written)) {
    const formula = readFormula(written, engine);
    if (formula) {
      return {
        formula,
        ...(/^=(?:DATE|TODAY)\(/.test(formula) && { format: "m/d/yyyy" }),
      };
    }
    return { isBrokenFormula: true, value: entry };
  }
  if (/^(?:true|false)$/i.test(written)) {
    return { value: written.toLowerCase() === "true" };
  }
  const number = readNumber(written) ?? readDate(written, rules);
  if (number) {
    return isTyped &&
      isPercent(format) &&
      !number.format &&
      Math.abs(number.value) >= 1
      ? { value: Number((number.value / 100).toPrecision(15)) }
      : number;
  }
  if (/^[+-]./.test(written) && !isPhoneNumber(written)) {
    const formula = readFormula(`=${written}`, engine);
    if (formula && namesOnlyFunctions(formula)) {
      return { formula };
    }
  }
  return { value: entry };
}

/** `+1-555-123-4567`, which Excel subtracts. */
const isPhoneNumber = (entry: string) =>
  /^\+\d+(?:[\s.()-]+\d+){2,}$/.test(entry) &&
  entry.replaceAll(/\D/g, "").length >= 8;

/** The formula as a file has it, or undefined where it isn't written as one. */
export function readFormula(entry: string, engine: SheetsEngine) {
  const completed = completedFormula(entry.trim());
  return completed !== undefined && isWritten(completed, engine)
    ? typedFormula(completed)
    : undefined;
}

/**
 * Whether the engine can read a formula. It gives one it can't read no result
 * at all, and one it can read but not calculate an error, as Excel's newest
 * functions are.
 */
function isWritten(formula: string, engine: SheetsEngine) {
  if (/\bLAMBDA\(/i.test(formula)) {
    return true;
  }
  const workbook = new engine.Workbook();
  try {
    if (workbook.sheetCount === 0) {
      workbook.addSheet("Sheet1");
    }
    const sheet = workbook.getSheet(0);
    sheet.setFormula("A1", `=IF(TRUE,1,${withoutSheets(formula).slice(1)})`);
    workbook.calculate();
    return !sheet.getCellAt(0, 0).is_empty;
  } catch {
    return false;
  } finally {
    workbook.free();
  }
}

type Read = { format?: string; value: number };

const DIGITS = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d*)?`;

/** A number with what may be written around it, or undefined where it is none, or has more digits than a cell keeps. */
function readNumber(entry: string): Read | undefined {
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)e[+-]?\d+$/i.test(entry)) {
    return { format: "0.00E+00", value: Number(entry) };
  }
  const fraction = /^([+-]?)(\d+) (\d{1,3})\/(\d{1,3})$/.exec(entry);
  if (fraction) {
    const [, sign, whole, top, bottom] = fraction;
    const value = Number(whole) + Number(top) / Number(bottom);
    return Number.isFinite(value)
      ? {
          format: (bottom?.length ?? 1) > 1 ? "# ??/??" : "# ?/?",
          value: Number((sign === "-" ? -value : value).toPrecision(15)),
        }
      : undefined;
  }
  const inParentheses = /^\((.*)\)$/.exec(entry);
  const signed = new RegExp(
    String.raw`^([+-]?)\s?([$\u20AC\u00A3\u00A5]?)\s?([+-]?)(${DIGITS})\s?([%\u20AC]?)$`,
  ).exec(inParentheses?.[1] ?? entry);
  const [, before = "", currency = "", after = "", digits = "", unit = ""] =
    signed ?? [];
  if (
    !/\d/.test(digits) ||
    (before && after) ||
    (inParentheses && (before || after || unit)) ||
    (currency && unit) ||
    digits
      .replace(/^[0,.]+/, "")
      .replaceAll(/\D/g, "")
      .replace(/0+$/, "").length > 15
  ) {
    return undefined;
  }
  const isNegative = Boolean(inParentheses) || before + after === "-";
  const size = Number(digits.replaceAll(",", ""));
  const value = isNegative ? -size : size;
  const decimals = digits.includes(".") ? ".00" : "";
  if (unit === "%") {
    return {
      format: `0${decimals}%`,
      value: Number((value / 100).toPrecision(15)),
    };
  }
  const grouped = `#,##0${decimals}`;
  const format =
    currency === "$"
      ? `$${grouped}_);[Red]($${grouped})`
      : currency === "€"
        ? `[$€-2]\\ ${grouped}`
        : unit === "€"
          ? `${grouped}\\ [$€-1]`
          : currency
            ? `[$${currency}]${grouped}`
            : digits.includes(",")
              ? grouped
              : undefined;
  return { ...(format && { format }), value };
}

/** The order `locale` writes a date's day, month and year in. */
const dateOrder = (locale: string) =>
  new Intl.DateTimeFormat(locale, { calendar: "gregory" })
    .formatToParts(new Date(2000, 0, 2))
    .flatMap(({ type }) =>
      type === "day" || type === "month" || type === "year" ? [type] : [],
    );

const DATE_FORMATS = {
  day: "dd/mm/yyyy",
  month: "m/d/yyyy",
  year: "yyyy-mm-dd",
};

const dateFormat = (locale: string) =>
  DATE_FORMATS[dateOrder(locale)[0] ?? "month"];

/** A date, a time, or both. */
function readDate(
  entry: string,
  { is1904, locale, now = new Date() }: EntryRules,
): Read | undefined {
  const time =
    /(?:^|[ T])(\d{1,2}):(\d{2})(?::(\d{2}))?(?: ?([ap])\.?m\.?)?$/i.exec(
      entry,
    );
  const clock = time && readTime(time);
  if (time && !clock) {
    return undefined;
  }
  const dated = time ? entry.slice(0, time.index) : entry;
  if (dated === "") {
    return clock ?? undefined;
  }
  const read = readCalendarDate(dated, locale, now);
  const serial = read && dateSerial(read.date, is1904);
  return read && serial !== undefined
    ? {
        format: clock
          ? `${/[dy]{2,}/.test(read.format) ? read.format : dateFormat(locale)} h:mm`
          : read.format,
        value: serial + (clock?.value ?? 0),
      }
    : undefined;
}

function readTime([, hours, minutes, seconds, half]: RegExpExecArray):
  | Read
  | undefined {
  const hour = Number(hours);
  if (
    Number(minutes) > 59 ||
    Number(seconds ?? 0) > 59 ||
    (half ? hour < 1 || hour > 12 : hour > 23)
  ) {
    return undefined;
  }
  const inDay = half ? (hour % 12) + (/p/i.test(half) ? 12 : 0) : hour;
  return {
    format: `h:mm${seconds ? ":ss" : ""}${half ? " AM/PM" : ""}`,
    value:
      (inDay * 3600 + Number(minutes) * 60 + Number(seconds ?? 0)) / 86_400,
  };
}

function readCalendarDate(
  entry: string,
  locale: string,
  now: Date,
): undefined | { date: CalendarDate; format: string } {
  const thisYear = now.getFullYear();
  const iso = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/.exec(entry);
  if (iso) {
    return {
      date: {
        day: Number(iso[4]),
        month: Number(iso[3]),
        year: Number(iso[1]),
      },
      format: dateFormat(locale),
    };
  }
  const order = dateOrder(locale);
  const numbers = /^(\d{1,2})([-/.])(\d{1,2})(?:\2(\d{4}|\d{2}))?$/.exec(entry);
  if (numbers) {
    const [, first, separator, second, year] = numbers;
    // 3.4 is a number, and 3.4.2026 a date only where dates have dots.
    if (separator === "." && (!year || order[0] !== "day")) {
      return undefined;
    }
    const isDayFirst = order.indexOf("day") < order.indexOf("month");
    const [day, month] = isDayFirst ? [first, second] : [second, first];
    return {
      date: {
        day: Number(day),
        month: Number(month),
        year: year ? fullYear(year) : thisYear,
      },
      format: year ? dateFormat(locale) : "d-mmm",
    };
  }
  const monthYear = /^(\d{1,2})[-/](\d{4})$/.exec(entry);
  if (monthYear) {
    return {
      date: { day: 1, month: Number(monthYear[1]), year: Number(monthYear[2]) },
      format: "mmm-yy",
    };
  }
  const named =
    /^(\d{1,2})[- ]([a-z]{3,9})\.?(?:(?:[- ]|, ?)(\d{4}|\d{2}))?$/i.exec(entry);
  const leading = /^([a-z]{3,9})\.?[- ](\d{1,2}|\d{4})(?:, ?(\d{4}))?$/i.exec(
    entry,
  );
  const name = named?.[2] ?? leading?.[1];
  const month = name && monthNumber(name);
  if (!month) {
    return undefined;
  }
  const day = named?.[1] ?? leading?.[2] ?? "";
  const year = named?.[3] ?? leading?.[3];
  return day.length === 4
    ? year
      ? undefined
      : { date: { day: 1, month, year: Number(day) }, format: "mmm-yy" }
    : {
        date: {
          day: Number(day),
          month,
          year: year ? fullYear(year) : thisYear,
        },
        format: year ? "d-mmm-yy" : "d-mmm",
      };
}

/** A year written with two digits is this century's up to 29, as in Excel. */
const fullYear = (year: string) =>
  year.length === 4
    ? Number(year)
    : Number(year) + (Number(year) < 30 ? 2000 : 1900);

function monthNumber(name: string) {
  const written = name.toLowerCase();
  const month = MONTHS.map((each) => each.toLowerCase()).findIndex(
    (each) =>
      each === written ||
      each.slice(0, 3) === written ||
      (written === "sept" && each === "september"),
  );
  return month === -1 ? undefined : month + 1;
}

/**
 * What a cell with a number opens for typing with, where its format makes
 * more of the number than its digits: the date, the time or the percentage.
 */
export function editedNumber(
  value: number,
  {
    format,
    is1904,
    isDate,
    locale,
  }: { format: string; is1904: boolean; isDate: boolean; locale: string },
) {
  if (isPercent(format)) {
    return `${Number((value * 100).toPrecision(15))}%`;
  }
  if (!isDate || value < 0) {
    return undefined;
  }
  const { day, month, year } = serialDate(value, is1904);
  const seconds = Math.min(Math.round((value % 1) * 86_400), 86_399);
  const pad = (number: number) => String(number).padStart(2, "0");
  const date = DATE_FORMATS[dateOrder(locale)[0] ?? "month"]
    .replace("yyyy", String(year))
    .replace("dd", pad(day))
    .replace("mm", pad(month))
    .replace("d", String(day))
    .replace("m", String(month));
  const hour = Math.floor(seconds / 3600);
  const time = `${hour % 12 || 12}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)} ${hour < 12 ? "AM" : "PM"}`;
  return value < 1 ? time : seconds === 0 ? date : `${date} ${time}`;
}
