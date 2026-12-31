import { addMonths, dateSerial, serialDate } from "./xlsx-dates";

/** A cell a fill reads, or what it writes: a formula, or a value. */
export type FillCell = {
  formula?: string;
  /** Whether its format shows its number as a date or a time. */
  isDate?: boolean;
  value: boolean | null | number | string;
};

const LISTS = [
  [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
  ],
  [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ],
].flatMap((names) => [names.map((name) => name.slice(0, 3)), names]);

/**
 * What a cell gets when a row or column of `source` cells is filled past its
 * ends, as Excel fills it. `at` is the cell's place counted from the first of
 * them: negative before it, and from `source.length` on after the last.
 *
 * Two numbers or more go on in a line, and one is repeated. Dates, weekdays,
 * months and text that ends in a number go on from one. Anything else repeats
 * in order. A formula is the source's own, for the caller to shift by
 * `from`, the place of the cell it came from.
 */
export function filledCell(
  source: FillCell[],
  at: number,
  { is1904 }: { is1904: boolean },
): { cell: FillCell; from: number } {
  const from = ((at % source.length) + source.length) % source.length;
  const repeated = source[from] ?? { value: null };
  const value = source.some(({ formula }) => formula)
    ? undefined
    : (numberAt(source, at, is1904) ??
      textAt(
        source.map((cell) => cell.value),
        at,
      ));
  return { cell: value === undefined ? repeated : { value }, from };
}

function numberAt(source: FillCell[], at: number, is1904: boolean) {
  const numbers = source.flatMap(({ value }) =>
    typeof value === "number" ? [value] : [],
  );
  const [first] = numbers;
  if (first === undefined || numbers.length < source.length) {
    return undefined;
  }
  const areDates = source.every(({ isDate }) => isDate);
  if (numbers.length === 1) {
    // A time alone goes on by the hour, a date by the day.
    return areDates ? round(first + (first < 1 ? at / 24 : at)) : first;
  }
  if (areDates) {
    const dates = numbers.map((number) => serialDate(number, is1904));
    const [start] = dates;
    const step = constantStep(dates.map((d) => d.year * 12 + d.month));
    if (
      start &&
      step &&
      dates.every(({ day }) => day === start.day) &&
      numbers.every(Number.isInteger)
    ) {
      return dateSerial(addMonths(start, step * at), is1904);
    }
  }
  return trend(numbers, at);
}

/** The straight line through the numbers, by least squares, at `at`. */
function trend(numbers: number[], at: number) {
  const step = constantStep(numbers);
  if (step !== undefined) {
    return round((numbers[0] ?? 0) + step * at);
  }
  const middle = (numbers.length - 1) / 2;
  const mean = numbers.reduce((sum, each) => sum + each, 0) / numbers.length;
  let across = 0;
  let along = 0;
  numbers.forEach((number, index) => {
    across += (index - middle) * (number - mean);
    along += (index - middle) ** 2;
  });
  return round(mean + (across / along) * (at - middle));
}

/** The number to the 15 digits a workbook has, without the noise adding decimals leaves (0.1 + 0.2). */
const round = (number: number) => Number(number.toPrecision(15));

/** What each number is more than the one before it, where that is the same for all of them. */
function constantStep(numbers: number[]) {
  const [first = 0, second] = numbers;
  if (second === undefined) {
    return undefined;
  }
  const step = round(second - first);
  return numbers.every(
    (number, index) => round(first + step * index) === round(number),
  )
    ? step
    : undefined;
}

function textAt(source: FillCell["value"][], at: number) {
  const texts = source.flatMap((value) =>
    typeof value === "string" && value !== "" ? [value] : [],
  );
  const [first] = texts;
  if (first === undefined || texts.length < source.length) {
    return undefined;
  }
  for (const names of LISTS) {
    const places = texts.map((text) =>
      names.findIndex((name) => name.toLowerCase() === text.toLowerCase()),
    );
    const step = texts.length === 1 ? 1 : constantStep(places);
    if (!places.includes(-1) && step !== undefined) {
      const place = (places[0] ?? 0) + step * at;
      const name =
        names[((place % names.length) + names.length) % names.length];
      return name && inCaseOf(name, first);
    }
  }
  const numbered = texts.map((text) => /^(.*?)(\d{1,15})$/s.exec(text));
  const [, lead = "", digits = ""] = numbered[0] ?? [];
  const numbers = numbered.map((match) => Number(match?.[2] ?? Number.NaN));
  const step = texts.length === 1 ? 1 : constantStep(numbers);
  if (
    !digits ||
    step === undefined ||
    numbered.some((match) => match?.[1] !== lead)
  ) {
    return undefined;
  }
  const next = Math.abs(Number(digits) + step * at);
  // Quarters start over after the fourth.
  const isQuarter =
    /^(?:q|qtr|quarter) ?$/i.test(lead) &&
    numbers.every((number) => number >= 1 && number <= 4);
  const shown = isQuarter
    ? ((((Number(digits) + step * at - 1) % 4) + 4) % 4) + 1
    : next;
  return `${lead}${String(shown).padStart(digits.length, "0")}`;
}

function inCaseOf(name: string, like: string) {
  return like === like.toUpperCase()
    ? name.toUpperCase()
    : like === like.toLowerCase()
      ? name.toLowerCase()
      : name;
}
