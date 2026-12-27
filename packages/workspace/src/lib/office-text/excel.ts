import {
  builtInFormat,
  formatNumber,
  general,
} from "@instrument-org/shared/number-format";
import {
  spreadsheetColor,
  THEME_COLOR_NAMES,
} from "@instrument-org/shared/spreadsheet-colors";

import {
  asSteps,
  capped,
  CellRanges,
  columnOf,
  lettersOf,
} from "./cell-ranges.ts";
import { chartLines, drawnText, outermost, pictureLabel } from "./drawings.ts";
import { type OfficePackage } from "./office-package.ts";
import { cellText } from "./phrases.ts";
import { type Asked, linesFrom, type Piece } from "./shown-lines.ts";
import {
  all,
  attr,
  type El,
  isOn,
  isTrue,
  kid,
  kids,
  relationId,
  words,
} from "./xml.ts";

/** The part of a cut sheet's room that notes on its cells may take, so its rows get the rest. */
const NOTES_SHARE = 0.4;

/** A sheet shown at all gets at least this many characters. */
const LEAST_SHEET_TEXT = 300;

type Row = {
  cells: [column: number, text: string][];
  hidden: boolean;
  row: number;
};

export type Sheet = {
  /** The first line it takes up of the whole text. */
  from: number;
  heading: string;
  hidden: boolean;
  name: string;
  /** What is true of its cells and not in them, after its rows. */
  notes: string[];
  /** Rows with anything in them, by their numbers. */
  rowNumbers: number[];
  /** The rows kept to be shown, by where they are in `rowNumbers`. */
  rows: Map<number, Row>;
  /** Columns with anything in them. */
  used: number[];
};

type WorkbookCounts = {
  charts: number;
  comments: number;
  errors: number;
  formulas: number;
  hiddenColumns: number;
  hiddenRows: number;
  pictures: number;
  textBoxes: number;
  /** Formulas the workbook was saved without a result for. */
  uncalculated: number;
};

export type WorkbookText = {
  pieces: Piece[];
  seen: WorkbookCounts;
  sheets: Sheet[];
  total: number;
};

/** Lines before a sheet's rows: its heading and its columns' letters. */
const LINES_BEFORE_ROWS = 2;

const linesOf = (sheet: Sheet) =>
  (sheet.rowNumbers.length > 0 ? LINES_BEFORE_ROWS : 1) +
  sheet.rowNumbers.length +
  sheet.notes.length;

/**
 * A workbook as text: each sheet's rows as they show, then what its cells
 * have that their values don't say. Every row counts as a line, and only the
 * rows that are to be shown are kept, so its size costs time and not memory.
 */
export function readExcel(
  pkg: OfficePackage,
  main: string,
  asked: Asked,
): WorkbookText {
  const reader = new WorkbookReader(pkg, main, asked);
  const sheets = reader.sheets();
  const total = sheets.reduce((lines, sheet) => lines + linesOf(sheet), 0);
  return {
    pieces:
      asked.offset === undefined
        ? startOfEach(sheets, asked)
        : onFrom(sheets, asked.offset, asked, total),
    seen: reader.seen,
    sheets,
    total,
  };
}

/** Everything where it fits, else the start of every sheet, a short one's whole. */
function startOfEach(sheets: Sheet[], { limit, room }: Asked): Piece[] {
  const costs = sheets.map((sheet) => {
    const end = sheet.from + linesOf(sheet) - 1;
    let cost = 0;
    for (let at = sheet.from; at <= end && cost <= room; at++) {
      const line = lineOf(sheet, at);
      // A row not kept is past the room for certain.
      cost = line === undefined ? Infinity : cost + line.length + 1;
    }
    return cost;
  });
  const pieces: Piece[] = [];
  let left = room;
  let linesLeft = limit ?? Infinity;
  // The shortest first, so what they don't need goes to the long ones.
  const order = sheets
    .map((_, index) => index)
    .toSorted((a, b) => (costs[a] ?? 0) - (costs[b] ?? 0) || a - b)
    // Where even the least for each is too much, the first sheets are shown.
    .filter(
      (index) => index < Math.max(1, Math.floor(room / LEAST_SHEET_TEXT)),
    );
  const shares = new Map<number, number>();
  for (const [done, index] of order.entries()) {
    const share = Math.min(
      costs[index] ?? 0,
      Math.floor(left / (order.length - done)),
    );
    shares.set(index, share);
    left -= share;
  }
  for (const [index, sheet] of sheets.entries()) {
    const share = shares.get(index);
    if (share === undefined || linesLeft <= 0) {
      break;
    }
    const lineAt = (line: number) => lineOf(sheet, line);
    const end = sheet.from + linesOf(sheet) - 1;
    const notesFrom = end - sheet.notes.length + 1;
    const whole = (costs[index] ?? Infinity) <= share;
    const notesRoom = Math.min(
      sheet.notes.reduce((cost, note) => cost + note.length + 1, 0),
      Math.floor(share * NOTES_SHARE),
    );
    const start = linesFrom(lineAt, {
      from: sheet.from,
      limit: linesLeft,
      room: whole ? share : share - notesRoom,
      to: whole ? end : notesFrom - 1,
    });
    linesLeft -= start.lines.length;
    pieces.push(start);
    if (!whole && sheet.notes.length > 0 && linesLeft > 0) {
      const notes = linesFrom(lineAt, {
        from: notesFrom,
        limit: linesLeft,
        room: notesRoom,
        to: end,
      });
      linesLeft -= notes.lines.length;
      pieces.push(notes);
    }
  }
  return pieces;
}

/** Lines from `offset` on, after the heading, column letters and first row of the sheet it lands in. */
function onFrom(
  sheets: Sheet[],
  offset: number,
  { limit, room }: Asked,
  total: number,
): Piece[] {
  const lineAt = (line: number) => {
    const sheet = sheets.findLast(({ from }) => from <= line);
    return sheet && lineOf(sheet, line);
  };
  const sheet = sheets.findLast(({ from }) => from <= offset);
  const top =
    sheet && offset > sheet.from
      ? linesFrom(lineAt, {
          from: sheet.from,
          room: Math.floor(room / 4),
          to: Math.min(offset - 1, sheet.from + LINES_BEFORE_ROWS),
        })
      : undefined;
  const topLength =
    top?.lines.reduce((length, line) => length + line.length + 1, 0) ?? 0;
  return [
    ...(top ? [top] : []),
    linesFrom(lineAt, {
      from: offset,
      limit,
      room: room - topLength,
      to: total,
    }),
  ];
}

/** One line of the whole text, undefined for a row that was not kept. */
function lineOf(sheet: Sheet, line: number): string | undefined {
  const at = line - sheet.from;
  const before = sheet.rowNumbers.length > 0 ? LINES_BEFORE_ROWS : 1;
  if (at === 0) {
    return sheet.heading;
  }
  if (at < before) {
    return `| | ${sheet.used.map(lettersOf).join(" | ")} |`;
  }
  const index = at - before;
  if (index >= sheet.rowNumbers.length) {
    return sheet.notes[index - sheet.rowNumbers.length];
  }
  const kept = sheet.rows.get(index);
  if (!kept) {
    return undefined;
  }
  const texts = new Map(kept.cells);
  const last = kept.cells.at(-1)?.[0] ?? 0;
  return `| ${kept.row}${kept.hidden ? " (hidden)" : ""} | ${sheet.used
    .filter((column) => column <= last)
    .map((column) => cellText(texts.get(column) ?? ""))
    .join(" | ")} |`;
}

/** How many rows the pieces shown have, and how many there are. */
export function rowsShown({ pieces, sheets }: WorkbookText) {
  const every = sheets.reduce((n, { rowNumbers }) => n + rowNumbers.length, 0);
  let shown = 0;
  for (const { from, lines } of pieces) {
    for (const sheet of sheets) {
      const first = sheet.from + LINES_BEFORE_ROWS;
      shown += Math.max(
        0,
        Math.min(from + lines.length, first + sheet.rowNumbers.length) -
          Math.max(from, first),
      );
    }
  }
  return { all: every, shown };
}

/** What lines `from` to `to` have, for saying they are left out. */
export function whatIsIn(sheets: Sheet[], from: number, to: number): string {
  const whole: string[] = [];
  const parts: string[] = [];
  for (const sheet of sheets) {
    const end = sheet.from + linesOf(sheet) - 1;
    if (end < from || sheet.from > to) {
      continue;
    }
    if (sheet.from >= from) {
      whole.push(`"${sheet.name}"`);
      continue;
    }
    const first = sheet.from + LINES_BEFORE_ROWS;
    const lastRow = first + sheet.rowNumbers.length - 1;
    if (from <= lastRow) {
      const [a, b] = [Math.max(from, first), Math.min(to, lastRow)];
      parts.push(
        `${rowsNamed(sheet.rowNumbers.slice(a - first, b - first + 1))} of "${sheet.name}"`,
      );
    }
    if (to > lastRow && sheet.notes.length > 0) {
      parts.push(`notes on the cells of "${sheet.name}"`);
    }
  }
  return [
    ...parts,
    ...(whole.length > 0
      ? [`${whole.length === 1 ? "sheet" : "sheets"} ${capped(whole)}`]
      : []),
  ].join(", ");
}

/** `row 3`, `rows 4-900`: from the first of `numbers` to the last. */
function rowsNamed(numbers: number[]): string {
  const [first = 0] = numbers;
  const last = numbers.at(-1) ?? first;
  return first === last ? `row ${first}` : `rows ${first}-${last}`;
}

type Format = {
  code: string;
  fill?: string;
  strike: boolean;
  textColor?: string;
};

class WorkbookReader {
  private readonly date1904: boolean;
  private readonly formats: Format[];
  /** Characters of rows still to be kept, over the whole read where it goes on from a line. */
  private keep: number;
  private readonly people: Map<string, string>;
  readonly seen: WorkbookCounts = {
    charts: 0,
    comments: 0,
    errors: 0,
    formulas: 0,
    hiddenColumns: 0,
    hiddenRows: 0,
    pictures: 0,
    textBoxes: 0,
    uncalculated: 0,
  };
  private readonly strings: string[] = [];
  private readonly workbook: El | undefined;

  private readonly pkg: OfficePackage;
  private readonly main: string;
  private readonly asked: Asked;

  constructor(pkg: OfficePackage, main: string, asked: Asked) {
    this.pkg = pkg;
    this.main = main;
    this.asked = asked;
    this.keep = asked.room;
    this.workbook = kids(pkg.xml(main))[0];
    this.date1904 = isTrue(attr(kid(this.workbook, "workbookPr"), "date1904"));
    const strings = pkg.partOf(main, "sharedStrings");
    if (strings) {
      pkg.xml(strings, {
        of: "sst",
        take: (si) => {
          this.strings.push(stringOf(si));
        },
      });
    }
    this.formats = this.readFormats();
    this.people = new Map(
      all(
        pkg.extra(pkg.partOf(main, "person"), "who wrote the comments"),
        "person",
      ).map((person) => [
        attr(person, "id") ?? "",
        attr(person, "displayName") ?? "",
      ]),
    );
  }

  sheets(): Sheet[] {
    const sheets: Sheet[] = [];
    let from = 1;
    for (const entry of kids(kid(this.workbook, "sheets"))) {
      const sheet = this.sheet(entry, from);
      from += linesOf(sheet);
      sheets.push(sheet);
    }
    return sheets;
  }

  private readFormats(): Format[] {
    const { main, pkg } = this;
    const scheme = all(
      pkg.extra(pkg.partOf(main, "theme"), "theme colors"),
      "clrScheme",
    )[0];
    const theme = THEME_COLOR_NAMES.map((name) => {
      const color = kids(kid(scheme, name))[0];
      return attr(color, "lastClr") ?? attr(color, "val") ?? "000000";
    });
    const colorOf = (el: El | undefined) =>
      el && spreadsheetColor((name) => el.attributes[name], theme);
    const styles = kids(
      pkg.extra(
        pkg.partOf(main, "styles"),
        "cell formats, so numbers show as stored",
      ),
    )[0];
    const codes = new Map(
      kids(kid(styles, "numFmts")).map((el) => [
        attr(el, "numFmtId"),
        attr(el, "formatCode") ?? "General",
      ]),
    );
    const fills = kids(kid(styles, "fills")).map((fill) => {
      const pattern = kid(fill, "patternFill");
      const color =
        (attr(pattern, "patternType") ?? "none") === "none"
          ? undefined
          : colorOf(kid(pattern, "fgColor"));
      return color === "#ffffff" ? undefined : color;
    });
    const fonts = kids(kid(styles, "fonts")).map((font) => {
      const color = kid(font, "color");
      const shown = colorOf(color);
      // Black, white and a link's blue are how text usually looks.
      const usual =
        ["#000000", "#ffffff"].includes(shown ?? "#000000") ||
        ["0", "1", "10"].includes(attr(color, "theme") ?? "");
      return {
        strike: isOn(kid(font, "strike")),
        textColor: usual ? undefined : shown,
      };
    });
    return kids(kid(styles, "cellXfs")).map((xf) => {
      const id = attr(xf, "numFmtId") ?? "0";
      const fill = fills[Number(attr(xf, "fillId") ?? 0)];
      const font = fonts[Number(attr(xf, "fontId") ?? 0)];
      return {
        code: codes.get(id) ?? builtInFormat(Number(id)),
        ...(fill && { fill }),
        strike: font?.strike ?? false,
        ...(font?.textColor && { textColor: font.textColor }),
      };
    });
  }

  private sheet(entry: El, from: number): Sheet {
    const name = attr(entry, "name") ?? "";
    const part = this.pkg.related(this.main, relationId(entry))?.target;
    const hidden = (attr(entry, "state") ?? "visible") !== "visible";
    const rowNumbers: number[] = [];
    const rows: Sheet["rows"] = new Map();
    const used = new Set<number>();
    const cells = new CellNotes();
    const { offset, room } = this.asked;
    if (offset === undefined) {
      this.keep = room;
    }
    let lastRow = 0;
    let doc: El | undefined;
    const problems: string[] = [];
    const take = (el: El) => {
      if (el.name !== "row") {
        return;
      }
      const row = Number(attr(el, "r") ?? lastRow + 1);
      lastRow = row;
      const index = rowNumbers.length;
      const line = from + LINES_BEFORE_ROWS + index;
      const wanted =
        this.keep > 0 &&
        (offset === undefined || line >= offset || index === 0);
      const shown: Row["cells"] = [];
      let hasContent = false;
      let lastColumn = 0;
      for (const cell of kids(el)) {
        const reference = attr(cell, "r");
        const column = reference ? columnOf(reference) : lastColumn + 1;
        lastColumn = column;
        const has = this.cell(cell, column, row, cells);
        if (has) {
          hasContent = true;
          used.add(column);
          if (wanted) {
            shown.push([column, this.textOf(cell)]);
          }
        }
      }
      if (!hasContent) {
        return;
      }
      const isHidden = isTrue(attr(el, "hidden"));
      if (isHidden) {
        this.seen.hiddenRows += 1;
        cells.hiddenRows.add(1, row);
      }
      rowNumbers.push(row);
      if (wanted) {
        rows.set(index, { cells: shown, hidden: isHidden, row });
        if (offset === undefined || line >= offset) {
          this.keep -= shown.reduce(
            (cost, [, text]) => cost + text.length + 3,
            9,
          );
        }
      }
    };
    try {
      doc = kids(
        part === undefined
          ? undefined
          : this.pkg.xml(part, { of: "sheetData", take }),
      )[0];
      if (!doc) {
        this.pkg.problems.push(`sheet "${name}"`);
        problems.push("[This sheet's part of the file is missing.]");
      }
    } catch (error) {
      const lastRead = rowNumbers.at(-1);
      this.pkg.problems.push(
        `${lastRead !== undefined ? "the end of " : ""}sheet "${name}"`,
      );
      problems.push(
        `[This sheet could not be read${lastRead === undefined ? "" : ` past row ${lastRead}`}: ${error instanceof Error ? error.message : String(error)}. Try \`python\` with openpyxl.]`,
      );
    }
    const hiddenColumns = kids(kid(doc, "cols")).filter((column) =>
      isTrue(attr(column, "hidden")),
    );
    const columns = [...used].sort((a, b) => a - b);
    const hiddenUsed = hiddenColumns.flatMap((el) => {
      const [first, last] = [Number(attr(el, "min")), Number(attr(el, "max"))];
      return columns.some((column) => column >= first && column <= last)
        ? [
            first === last
              ? lettersOf(first)
              : `${lettersOf(first)}:${lettersOf(last)}`,
          ]
        : [];
    });
    this.seen.hiddenColumns += hiddenUsed.length;
    const rowCount = rowNumbers.length;
    return {
      from,
      heading: `--- Sheet "${name}"${hidden ? " (hidden)" : ""}, ${
        rowCount === 0
          ? problems.length > 0
            ? "not read"
            : "no cells with anything in them"
          : `${rowsNamed(rowNumbers)}, ${columns.length === 1 ? `column ${lettersOf(columns[0] ?? 0)}` : `columns ${lettersOf(columns[0] ?? 0)}:${lettersOf(columns.at(-1) ?? 0)}`}`
      } ---`,
      hidden,
      name,
      notes: [
        ...problems,
        ...cells.lines(),
        ...(hiddenUsed.length > 0
          ? [`Hidden columns: ${capped(hiddenUsed)}`]
          : []),
        ...(doc && part ? this.notesOf(doc, part) : []),
      ].flatMap((note) => note.split("\n")),
      rowNumbers,
      rows,
      used: columns,
    };
  }

  /** Notes what a cell has beside its value. Whether it has anything to show. */
  private cell(
    cell: El,
    column: number,
    row: number,
    notes: CellNotes,
  ): boolean {
    const f = kid(cell, "f");
    const raw = kid(cell, "v");
    const type = attr(cell, "t");
    const format = this.formats[Number(attr(cell, "s") ?? 0)];
    if (f) {
      this.seen.formulas += 1;
      notes.formula(f, column, row);
      if (isUncalculated(cell)) {
        this.seen.uncalculated += 1;
      }
    }
    if (type === "e") {
      this.seen.errors += 1;
      notes.add("errors", words(raw), column, row);
    }
    const has =
      f !== undefined ||
      type === "inlineStr" ||
      (raw !== undefined && words(raw) !== "");
    if (format?.fill) {
      notes.add("fills", format.fill, column, row);
    }
    if (has && format?.textColor) {
      notes.add("textColors", format.textColor, column, row);
    }
    if (has && format?.strike) {
      notes.struck.add(column, row);
    }
    return has;
  }

  /** A cell as its sheet shows it. */
  private textOf(cell: El): string {
    const raw = words(kid(cell, "v"));
    if (isUncalculated(cell)) {
      return "(not calculated)";
    }
    switch (attr(cell, "t") ?? "n") {
      case "b": {
        return raw === "1" ? "TRUE" : "FALSE";
      }
      case "inlineStr": {
        return stringOf(kid(cell, "is"));
      }
      case "n": {
        const value = Number(raw);
        if (raw === "" || Number.isNaN(value)) {
          return raw;
        }
        const code = this.formats[Number(attr(cell, "s") ?? 0)]?.code;
        const shown = code
          ? formatNumber(value, code, this.date1904)
          : general(value);
        return shown.trim() === ""
          ? `${general(value)} (hidden by its number format)`
          : shown;
      }
      case "s": {
        return this.strings[Number(raw)] ?? "";
      }
      default: {
        return withoutEscapes(raw);
      }
    }
  }

  /** What a sheet has apart from its cells: merges, links, comments, charts, pictures. */
  private notesOf(doc: El, part: string): string[] {
    const { pkg } = this;
    const lines: string[] = [];
    const merges = kids(kid(doc, "mergeCells")).map(
      (el) => attr(el, "ref") ?? "",
    );
    if (merges.length > 0) {
      lines.push(`Merged: ${capped(merges)}`);
    }
    const rules = kids(doc).flatMap((el) =>
      el.name === "conditionalFormatting" ? [attr(el, "sqref") ?? ""] : [],
    );
    if (rules.length > 0) {
      lines.push(
        `Colored by a rule when shown, which is not worked out here: ${capped([...new Set(rules)])}`,
      );
    }
    const links = kids(kid(doc, "hyperlinks")).flatMap((el) => {
      const id = relationId(el);
      const target = id && pkg.related(part, id)?.target;
      return target ? [`- ${attr(el, "ref") ?? ""}: ${target}`] : [];
    });
    if (links.length > 0) {
      lines.push("Links:", ...links);
    }
    const comments = this.commentsOf(part);
    if (comments.length > 0) {
      this.seen.comments += comments.length;
      lines.push("Comments:", ...comments.map((text) => `- ${text}`));
    }
    const drawing = pkg.partOf(part, "drawing");
    if (drawing) {
      for (const anchor of kids(
        kids(pkg.extra(drawing, "a sheet's charts and pictures"))[0],
      )) {
        lines.push(...this.drawn(anchor, drawing));
      }
    }
    return lines;
  }

  private commentsOf(part: string): string[] {
    const oneLine = (text: string) =>
      withoutEscapes(text)
        .trim()
        .replaceAll(/\s*[\r\n]+\s*/g, " / ");
    const threads = all(
      this.pkg.extra(this.pkg.partOf(part, "threadedComment"), "comments"),
      "threadedComment",
    );
    const threaded = new Set(threads.map((el) => attr(el, "ref")));
    const list = this.pkg.extra(this.pkg.partOf(part, "comments"), "comments");
    const authors = kids(all(list, "authors")[0]).map(words);
    return [
      ...threads.map((el) => {
        const who = this.people.get(attr(el, "personId") ?? "") || "someone";
        return `${attr(el, "ref") ?? ""}, ${attr(el, "parentId") ? "reply by " : ""}${who}${isTrue(attr(el, "done")) ? " (resolved)" : ""}: ${oneLine(words(kid(el, "text")))}`;
      }),
      // Excel keeps a copy of a thread as one comment, for programs from before threads.
      ...all(list, "comment")
        .filter((el) => !threaded.has(attr(el, "ref")))
        .map(
          (el) =>
            `${attr(el, "ref") ?? ""}, ${authors[Number(attr(el, "authorId"))] || "someone"}: ${oneLine(stringOf(kid(el, "text")))}`,
        ),
    ];
  }

  /** What one thing drawn over the cells is or says, and the cell it starts at. */
  private drawn(anchor: El, drawing: string): string[] {
    const from = kid(anchor, "from");
    const at = from
      ? `At ${lettersOf(Number(words(kid(from, "col"))) + 1)}${Number(words(kid(from, "row"))) + 1}: `
      : "";
    const named = (id: string | undefined) =>
      this.pkg.related(drawing, id)?.target;
    const boxes = outermost(anchor, "sp")
      .map((sp) => drawnText(kid(sp, "txBody")).replaceAll("\n", " / "))
      .filter(Boolean)
      .map((text) => `[text box: ${text}]`);
    const charts = outermost(anchor, "chart").flatMap((chart) => {
      const target = named(relationId(chart));
      return target ? chartLines(this.pkg, target, "cells") : [];
    });
    const pictures = outermost(anchor, "pic").map((pic) => {
      const [blip] = all(pic, "blip");
      return pictureLabel(
        blip && named(relationId(blip, "embed") ?? relationId(blip, "link")),
        attr(all(pic, "cNvPr")[0], "descr"),
      );
    });
    this.seen.textBoxes += boxes.length;
    this.seen.charts += charts.length;
    this.seen.pictures += pictures.length;
    return [...boxes, ...charts, ...pictures].map((text) => `${at}${text}`);
  }
}

/** A formula saved with no result, as a program that works none out writes one. */
const isUncalculated = (cell: El) =>
  kid(cell, "f") !== undefined &&
  (attr(cell, "t") ?? "n") === "n" &&
  words(kid(cell, "v")) === "";

/** Excel writes a character XML has no room for as `_x000D_`. */
const withoutEscapes = (text: string) =>
  text.replaceAll(/_x([0-9A-F]{4})_/gi, (_, hex: string) =>
    String.fromCodePoint(Number.parseInt(hex, 16)),
  );

/** A string's words in all its runs, without the reading aids Japanese text has. */
const stringOf = (el: El | undefined): string =>
  withoutEscapes(
    kids(el)
      .map((child) =>
        child.name === "t"
          ? words(child)
          : child.name === "r"
            ? words(kid(child, "t"))
            : "",
      )
      .join(""),
  );

/** What a sheet's cells have that their values don't say, by cell. */
class CellNotes {
  readonly hiddenRows = new CellRanges();
  readonly struck = new CellRanges();
  private readonly formulas = new Map<
    string,
    { cells: CellRanges; first: string }
  >();
  private readonly shared = new Map<string, string>();
  private readonly kinds = {
    errors: new Map<string, CellRanges>(),
    fills: new Map<string, CellRanges>(),
    textColors: new Map<string, CellRanges>(),
  };

  add(
    kind: keyof CellNotes["kinds"],
    value: string,
    column: number,
    row: number,
  ) {
    const cells = this.kinds[kind].get(value) ?? new CellRanges();
    this.kinds[kind].set(value, cells);
    cells.add(column, row);
  }

  formula(f: El, column: number, row: number) {
    const own = words(f);
    const id = attr(f, "si");
    let key = own ? asSteps(own, column, row) : undefined;
    if (id !== undefined) {
      // Only the first cell of a shared formula has it written out.
      if (key !== undefined) {
        this.shared.set(id, key);
      } else {
        key = this.shared.get(id);
      }
    }
    key ??= `(${attr(f, "t") ?? "formula"}, not written out in the file)`;
    const group = this.formulas.get(key) ?? {
      cells: new CellRanges(),
      first: own ? `=${own}` : key,
    };
    this.formulas.set(key, group);
    // An array formula's other cells have only their values.
    const [start, end] = (
      attr(f, "t") === "array" ? (attr(f, "ref") ?? "") : ""
    ).split(":");
    group.cells.add(
      column,
      row,
      start && end ? Math.max(1, columnOf(end) - columnOf(start) + 1) : 1,
      start && end
        ? Math.max(
            1,
            Number(/\d+/.exec(end)?.[0]) - Number(/\d+/.exec(start)?.[0]) + 1,
          )
        : 1,
    );
  }

  lines(): string[] {
    const kind = (title: string, found: Map<string, CellRanges>) =>
      found.size === 0
        ? []
        : [
            title,
            ...[...found].map(
              ([value, cells]) => `- ${value}: ${cells.toString()}`,
            ),
          ];
    return [
      ...(this.formulas.size > 0
        ? [
            "Formulas (every other cell is typed in):",
            ...[...this.formulas.values()].map(
              ({ cells, first }) =>
                `- ${cells.toString()}: ${first}${cells.size > 1 ? ", filled the same way" : ""}`,
            ),
          ]
        : []),
      ...kind("Errors:", this.kinds.errors),
      ...kind("Cell colors:", this.kinds.fills),
      ...kind("Text colors:", this.kinds.textColors),
      ...(this.struck.size > 0
        ? [`Struck through: ${this.struck.toString()}`]
        : []),
      ...(this.hiddenRows.size > 0
        ? [`Hidden rows: ${this.hiddenRows.toString().replaceAll("A", "")}`]
        : []),
    ];
  }
}
