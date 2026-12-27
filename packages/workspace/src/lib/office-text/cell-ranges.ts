/** Range lists past this many places are cut, saying how many more there are. */
const MAX_PLACES = 80;

type Run = { column: number; end: number; start: number; wide: number };

export const columnOf = (reference: string): number => {
  let column = 0;
  for (const char of reference) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 65 || code > 90) {
      break;
    }
    column = column * 26 + code - 64;
  }
  return column;
};

export const lettersOf = (column: number): string =>
  column <= 0
    ? ""
    : lettersOf(Math.floor((column - 1) / 26)) +
      String.fromCodePoint(65 + ((column - 1) % 26));

/** Cells added row by row, kept as ranges: a million filled down a column are one. */
export class CellRanges {
  size = 0;
  private readonly last = new Map<number, Run>();
  private readonly runs: Run[] = [];

  add(column: number, row: number, wide = 1, tall = 1) {
    this.size += wide * tall;
    const last = this.last.get(column);
    if (last?.end === row - 1 && last.wide === wide) {
      last.end += tall;
      return;
    }
    const run = { column, end: row + tall - 1, start: row, wide };
    this.runs.push(run);
    this.last.set(column, run);
  }

  /** `D2:D5, F7`, with ranges side by side as one. */
  toString(): string {
    const joined: Run[] = [];
    const byRightEdge = new Map<string, Run>();
    for (const run of this.runs.toSorted(
      (a, b) => a.column - b.column || a.start - b.start,
    )) {
      const beside = byRightEdge.get(`${run.start}/${run.end}/${run.column}`);
      if (beside) {
        beside.wide += run.wide;
      } else {
        joined.push({ ...run });
      }
      const grown = beside ?? joined.at(-1);
      if (grown) {
        byRightEdge.set(
          `${run.start}/${run.end}/${grown.column + grown.wide}`,
          grown,
        );
      }
    }
    const places = joined
      .toSorted((a, b) => a.start - b.start || a.column - b.column)
      .map(({ column, end, start, wide }) => {
        const from = `${lettersOf(column)}${start}`;
        const to = `${lettersOf(column + wide - 1)}${end}`;
        return from === to ? from : `${from}:${to}`;
      });
    return capped(places);
  }
}

/** Places in a row, cut to the first ones with how many more there are. */
export const capped = (places: string[]) =>
  places.length > MAX_PLACES
    ? `${places.slice(0, MAX_PLACES).join(", ")} (and ${(places.length - MAX_PLACES).toLocaleString("en-US")} more places, which \`python\` with openpyxl can list)`
    : places.join(", ");

/**
 * A formula with each cell it names as a step from its own, so one filled
 * down or across reads the same in every cell. Names in quotes (a sheet, a
 * text) are left as they are.
 */
export const asSteps = (formula: string, column: number, row: number) =>
  formula.replaceAll(
    /'[^']*'|"[^"]*"|(?<![\w.])(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w(!.])/g,
    (
      whole,
      fixedColumn: string | undefined,
      letters: string | undefined,
      fixedRow: string | undefined,
      digits: string | undefined,
    ) =>
      letters === undefined || digits === undefined
        ? whole
        : `R${fixedRow ? digits : `[${Number(digits) - row}]`}C${fixedColumn ? letters : `[${columnOf(letters) - column}]`}`,
  );
