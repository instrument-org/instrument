// Delimited text as the bytes it is: every field's span in the file, so an
// edit is a splice of that span and nothing else in the file moves. Quoting,
// line endings, a byte-order mark and a trailing newline all stay as the file
// had them, because nothing here ever serializes a table back out.
import Papa from "papaparse";
import { group, isEqual } from "radashi";

const QUOTE = 34; // "
const CR = 13;
const LF = 10;

export interface CsvDocument {
  bom: boolean;
  delimiter: string;
  /** The file's line ending, from its first line break outside quotes. */
  eol: "\n" | "\r" | "\r\n";
  /** Where each field's text ends in `text`, exclusive, quotes included. */
  fieldEnd: Int32Array;
  /** Whether each field is written quoted. */
  fieldQuoted: Uint8Array;
  /** Where each field's text starts in `text`, its opening quote included. */
  fieldStart: Int32Array;
  /** The header's record, or -1 in a file with no records at all. */
  headerRecord: number;
  /** Each record's first field, as an index into the field arrays; one more entry than records. */
  recordField: Int32Array;
  /** The record behind each grid row, in file order, blank lines skipped. */
  rowRecords: number[];
  text: string;
  /** Each record's fields as they read, unquoted and unescaped. */
  values: string[][];
}

/**
 * One thing the person did to the table, held until it is on disk so it can be
 * made again on top of a version of the file someone else wrote meanwhile.
 */
export type CsvEdit =
  | {
      cells: {
        /** The value the cell had when it was edited. */
        before: string;
        column: number;
        ref: RecordRef;
        value: string;
      }[];
      /** What `columnNames` gives for the table they were edited in, for finding a column that moved. */
      columns: string[];
      kind: "cells";
    }
  | { kind: "addColumn"; name: string }
  | {
      /** What `columnNames` gives for the table the rows were made for. */
      columns: string[];
      kind: "appendRows";
      /** Each row's values, one for each of `columns`. */
      rows: string[][];
    }
  | { kind: "deleteRows"; refs: RecordRef[] }
  | { column: number; kind: "dropEmptyColumn"; name: string }
  | { kind: "insertRow"; ref: RecordRef; where: "above" | "below" }
  | {
      /** The column names the rows were written under. */
      header: string[];
      kind: "restoreRows";
      /** Rows that stood together, as text, and the record above them. */
      runs: { above: RecordRef; rows: string[] }[];
      /** How many rows said what each deleted one did, once those were gone. */
      standing: ReadonlyMap<string, number>;
      /** How many columns the rows were written across. */
      width: number;
    };

export interface ReplayNotes {
  /** Cells whose row or column had to be found by position rather than by its text. */
  byPosition: number;
  /** Cells the other writer also changed, where the person's value was kept. */
  keptYours: number;
  /** Edits whose row or column is gone from the other version, and were dropped. */
  lost: number;
}

export interface Splice {
  from: number;
  insert: string;
  to: number;
}

/** A record an edit was made to, and how to find it again. */
interface RecordRef {
  /** Set for the header, found again as the header whatever it says. */
  isHeader?: boolean;
  /** The record's text when the edit was made. */
  key: string;
  record: number;
}

/**
 * Makes one edit on a parsed file: the new text, and the edit restated in
 * terms of that file, so a later replay starts from where it landed.
 */
export function applyEdit(
  doc: CsvDocument,
  edit: CsvEdit,
  notes: ReplayNotes,
): null | { edit: CsvEdit; text: string } {
  switch (edit.kind) {
    case "addColumn": {
      return {
        edit,
        text: applySplices(doc.text, spliceAddColumn(doc, edit.name)),
      };
    }
    case "appendRows": {
      const columns = columnNames(doc);
      const columnNow = columnMoves(edit.columns, columns);
      const places = edit.columns.map((_, column) => columnNow(column));
      const rows = edit.rows.map((values) => {
        const row = columns.map(() => "");
        for (const [column, value] of values.entries()) {
          const at = places[column] ?? null;
          if (at !== null) {
            row[at] = value;
          } else if (value !== "") {
            notes.lost += 1;
          }
        }
        return row;
      });
      const { end } = recordSpan(doc, lastRowOf(doc));
      return {
        edit: { columns, kind: "appendRows", rows },
        text: applySplices(doc.text, [
          {
            from: end,
            insert: rows.map((row) => doc.eol + encodeRow(doc, row)).join(""),
            to: end,
          },
        ]),
      };
    }
    case "cells": {
      const columns = columnNames(doc);
      const columnNow = columnMoves(edit.columns, columns);
      const written = new Map<number, Map<number, string>>();
      const cells: Extract<CsvEdit, { kind: "cells" }>["cells"] = [];
      const found = new Map<string, ReturnType<typeof locate>>();
      for (const cell of edit.cells) {
        const cacheKey = `${cell.ref.record}\u0000${cell.ref.key}`;
        const at = found.has(cacheKey)
          ? found.get(cacheKey)
          : locate(doc, cell.ref);
        found.set(cacheKey, at ?? null);
        if (!at) {
          notes.lost += 1;
          continue;
        }
        const column = columnNow(cell.column);
        const isRenamed =
          column !== null && columns[column] !== edit.columns[cell.column];
        // Gone, or a rename of a column someone else renamed.
        if (column === null || (cell.ref.isHeader && isRenamed)) {
          notes.lost += 1;
          continue;
        }
        if (isRenamed || column !== cell.column || !at.exact) {
          notes.byPosition += 1;
        }
        const current = doc.values[at.record]?.[column] ?? "";
        if (current === cell.value) {
          continue;
        }
        if (current !== cell.before) {
          notes.keptYours += 1;
        }
        const inRow = written.get(at.record) ?? new Map<number, string>();
        written.set(at.record, inRow.set(column, cell.value));
        cells.push({
          ...cell,
          before: current,
          column,
          ref: refTo(doc, at.record),
        });
      }
      return {
        edit: { cells, columns, kind: "cells" },
        text: applySplices(
          doc.text,
          [...written].flatMap(([record, values]) =>
            spliceCells(doc, record, values),
          ),
        ),
      };
    }
    case "deleteRows": {
      const refs: RecordRef[] = [];
      for (const ref of edit.refs) {
        const at = locate(doc, ref);
        // A row that changed under a delete is left alone: the other
        // writer's version of it is not the row the person chose to remove.
        if (!at?.exact) {
          notes.lost += 1;
          continue;
        }
        refs.push({ key: ref.key, record: at.record });
      }
      return {
        edit: { kind: "deleteRows", refs },
        text: applySplices(
          doc.text,
          spliceDeleteRows(
            doc,
            refs.map((ref) => ref.record),
          ),
        ),
      };
    }
    case "dropEmptyColumn": {
      const column = findEmptyColumn(doc, edit);
      if (column === null) {
        notes.lost += 1;
        return null;
      }
      return {
        edit: { ...edit, column },
        text: applySplices(doc.text, spliceDropColumn(doc, column)),
      };
    }
    case "insertRow": {
      const at = locate(doc, edit.ref);
      if (!at) {
        notes.lost += 1;
        return null;
      }
      if (!at.exact) {
        notes.byPosition += 1;
      }
      return {
        edit: {
          ...edit,
          ref: { key: recordKey(doc, at.record), record: at.record },
        },
        text: applySplices(doc.text, [
          spliceInsertRow(doc, at.record, edit.where),
        ]),
      };
    }
    case "restoreRows": {
      const header = doc.values[doc.headerRecord];
      // Under other columns the values would read as something else.
      if (!header || edit.header.some((name, i) => header[i] !== name)) {
        notes.lost += edit.runs.length;
        return null;
      }
      const sayingOf = (row: string) =>
        saying(parseCsv(row, doc.delimiter).values[0]);
      // Rows someone else has already brought back.
      const back = countRows(
        doc,
        new Set(edit.runs.flatMap(({ rows }) => rows.map(sayingOf))),
        edit.width,
      );
      for (const [said, count] of edit.standing) {
        back.set(said, (back.get(said) ?? 0) - count);
      }
      const runs = edit.runs.flatMap(({ above, rows }) => {
        const missing = rows.filter((row) => {
          const said = sayingOf(row);
          const count = back.get(said) ?? 0;
          back.set(said, count - 1);
          return count <= 0;
        });
        const record = locate(doc, above)?.record ?? doc.values.length - 1;
        return missing.length > 0
          ? [{ above: refTo(doc, record), rows: missing }]
          : [];
      });
      if (runs.length === 0) {
        return null;
      }
      return {
        edit: { ...edit, runs },
        text: applySplices(
          doc.text,
          runs.map(({ above, rows }) => {
            const { end } = recordSpan(doc, above.record);
            return {
              from: end,
              insert: rows.map((row) => doc.eol + row).join(""),
              to: end,
            };
          }),
        ),
      };
    }
  }
}

/**
 * Applies splices computed against one text, which must not overlap, in one
 * pass: a column added to every row of a large file is thousands of splices.
 */
export function applySplices(text: string, splices: Splice[]) {
  const ordered = splices.toSorted((a, b) => a.from - b.from || a.to - b.to);
  const parts: string[] = [];
  let at = 0;
  for (const { from, insert, to } of ordered) {
    parts.push(text.slice(at, from), insert);
    at = to;
  }
  parts.push(text.slice(at));
  return parts.join("");
}

/**
 * The cells that differ between two versions, by grid row and column in the
 * newer one. Records the two share at the top and bottom are skipped by their
 * text, so a row added or removed in the middle does not mark everything
 * after it as changed.
 */
export function changedCells(before: CsvDocument, after: CsvDocument) {
  const changed = new Set<string>();
  const a = before.values.length;
  const b = after.values.length;
  const { bottom, top } = sharedEnds(before, after);
  const rowOf = new Map(after.rowRecords.map((record, row) => [record, row]));
  const sameShape = a === b;
  for (let record = top; record < b - bottom; record += 1) {
    const row = rowOf.get(record);
    const next = after.values[record] ?? [];
    const previous = sameShape ? (before.values[record] ?? []) : null;
    for (const [column, element] of next.entries()) {
      if (previous?.[column] === element) {
        continue;
      }
      changed.add(
        row === undefined
          ? record === after.headerRecord
            ? `h:${column}`
            : ""
          : `${row}:${column}`,
      );
    }
  }
  changed.delete("");
  return changed;
}

/**
 * The delimiter a file uses: a tab for `.tsv`, which Papa could guess wrong on
 * a first line holding more commas than tabs, and Papa's guess otherwise.
 */
export function detectDelimiter(filename: string, text: string) {
  if (filename.toLowerCase().endsWith(".tsv")) {
    return "\t";
  }
  const guessed = Papa.parse(text.slice(0, 64 * 1024), { preview: 50 }).meta
    .delimiter;
  return guessed || ",";
}

/**
 * An edit restated for another version of the file, each row it changes or
 * deletes found by what the row says, wherever it now is; null when any is
 * gone or says something else. Quoting and empty fields at a row's end don't
 * count: undoing a cell can leave its field quoted, and a new column adds an
 * empty one to every row. A renamed column is found by the name it was given.
 */
export function findEditedRows(
  doc: CsvDocument,
  edit: CsvEdit,
): CsvEdit | null {
  if (edit.kind !== "cells" && edit.kind !== "deleteRows") {
    return edit;
  }
  const recordsBySaying = group(doc.rowRecords, (record) =>
    saying(doc.values[record]),
  );
  // The nearest row that says what the edited one did, taken out so that rows
  // that say the same are each found once.
  const take = (ref: RecordRef) => {
    const said = saying(parseCsv(ref.key, doc.delimiter).values[0]);
    const records = recordsBySaying[said] ?? [];
    let low = 0;
    let high = records.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((records[middle] ?? 0) < ref.record) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    const above = records[low - 1] ?? -Infinity;
    const below = records[low] ?? Infinity;
    const isBelow = below - ref.record <= ref.record - above;
    return records.splice(isBelow ? low : low - 1, 1)[0];
  };
  if (edit.kind === "deleteRows") {
    const refs: RecordRef[] = [];
    for (const ref of edit.refs) {
      const record = take(ref);
      if (record === undefined) {
        return null;
      }
      refs.push(refTo(doc, record));
    }
    return { kind: "deleteRows", refs };
  }
  const header = doc.values[doc.headerRecord] ?? [];
  const found = new Map<number, number>();
  for (const { before, column, ref } of edit.cells) {
    if (ref.isHeader) {
      if (header[column] !== before) {
        return null;
      }
      found.set(ref.record, doc.headerRecord);
      continue;
    }
    if (found.has(ref.record)) {
      continue;
    }
    const record = take(ref);
    if (record === undefined) {
      return null;
    }
    found.set(ref.record, record);
  }
  return {
    cells: edit.cells.map((cell) => {
      const record = found.get(cell.ref.record) ?? cell.ref.record;
      return {
        ...cell,
        ref: refTo(doc, record),
      };
    }),
    // The row says the same, so each cell is where it was in it, whatever its
    // column is called.
    columns: columnNames(doc),
    kind: "cells",
  };
}

/** The edit that takes back `edit`, which made `after` out of `before`. */
export function inverseOf(
  edit: CsvEdit,
  before: CsvDocument,
  after: CsvDocument,
): CsvEdit {
  switch (edit.kind) {
    case "addColumn": {
      return {
        column: widthOf(before),
        kind: "dropEmptyColumn",
        name: edit.name,
      };
    }
    case "appendRows": {
      const first = lastRowOf(before) + 1;
      return {
        kind: "deleteRows",
        refs: edit.rows.map((_, i) => refTo(after, first + i)),
      };
    }
    case "cells": {
      return {
        cells: edit.cells.map((cell) => ({
          ...cell,
          before: cell.value,
          ref: refTo(after, cell.ref.record),
          value: cell.before,
        })),
        columns: columnNames(after),
        kind: "cells",
      };
    }
    case "deleteRows": {
      const records = [...new Set(edit.refs.map((ref) => ref.record))].toSorted(
        (a, b) => a - b,
      );
      const runs: Extract<CsvEdit, { kind: "restoreRows" }>["runs"] = [];
      let last = -1;
      for (const [deletedAbove, record] of records.entries()) {
        const row = recordKey(before, record);
        const run = runs.at(-1);
        if (run && record === last + 1) {
          run.rows.push(row);
        } else {
          runs.push({
            above: refTo(after, record - deletedAbove - 1),
            rows: [row],
          });
        }
        last = record;
      }
      return {
        header: before.values[before.headerRecord] ?? [],
        kind: "restoreRows",
        runs,
        standing: countRows(
          after,
          new Set(records.map((record) => saying(before.values[record]))),
          widthOf(before),
        ),
        width: widthOf(before),
      };
    }
    case "dropEmptyColumn": {
      return { kind: "addColumn", name: edit.name };
    }
    case "insertRow": {
      const { record } = edit.ref;
      return {
        kind: "deleteRows",
        refs: [refTo(after, edit.where === "above" ? record : record + 1)],
      };
    }
    case "restoreRows": {
      const refs: RecordRef[] = [];
      for (const { above, rows } of edit.runs.toSorted(
        (a, b) => a.above.record - b.above.record,
      )) {
        const first = above.record + refs.length + 1;
        refs.push(...rows.map((_, i) => refTo(after, first + i)));
      }
      return { kind: "deleteRows", refs };
    }
  }
}

/** Where a table's columns and records are in its next version, by index; null for one that is gone. */
export interface CsvMoves {
  column: (column: number) => null | number;
  record: (record: number) => null | number;
}

/**
 * Where one of the person's own edits, restated against the table it was made
 * on, moves what it leaves. A row inserted above another takes that one's
 * place, as its cells are the next to be typed in.
 */
export function movesOfEdit(edit: CsvEdit): CsvMoves {
  const stay = (index: number) => index;
  switch (edit.kind) {
    case "addColumn":
    case "appendRows":
    case "cells": {
      return { column: stay, record: stay };
    }
    case "deleteRows": {
      const deleted = new Set(edit.refs.map(({ record }) => record));
      const sorted = [...deleted].toSorted((a, b) => a - b);
      return {
        column: stay,
        record: (record) =>
          deleted.has(record) ? null : record - countBelow(sorted, record),
      };
    }
    case "dropEmptyColumn": {
      return {
        column: (column) =>
          column === edit.column
            ? null
            : column - (column > edit.column ? 1 : 0),
        record: stay,
      };
    }
    case "insertRow": {
      return {
        column: stay,
        record: (record) => record + (record > edit.ref.record ? 1 : 0),
      };
    }
    case "restoreRows": {
      return {
        column: stay,
        record: (record) =>
          edit.runs.reduce(
            (at, { above, rows }) =>
              above.record < record ? at + rows.length : at,
            record,
          ),
      };
    }
  }
}

/**
 * Where a table's columns and records are in a version someone else wrote: a
 * record by what it says in the columns both have, in order among those that
 * say the same, or in its place when only what it says changed. Null when
 * neither tells it from another.
 */
export function movesOfWrite(
  before: CsvDocument,
  after: CsvDocument,
): CsvMoves {
  const count = before.values.length;
  const shared = sharedRows(before, after);
  const { bottom, top } = sharedEnds(before, after);
  const found = new Map<number, number>();
  for (const [said, records] of Object.entries(shared.recordsBefore)) {
    const now = shared.recordsAfter[said];
    if (records && now?.length === records.length) {
      for (const [index, record] of records.entries()) {
        found.set(record, now[index] ?? record);
      }
    }
  }
  return {
    column: columnMoves(columnNames(before), columnNames(after)),
    record: (record) => {
      if (record < top) {
        return record;
      }
      if (record >= count - bottom) {
        return record - count + after.values.length;
      }
      const at = found.get(record);
      if (at !== undefined) {
        return at;
      }
      const said = shared.before.get(record);
      const standing = shared.after.get(record);
      return count === after.values.length &&
        said !== undefined &&
        standing !== undefined &&
        shared.recordsAfter[said] === undefined &&
        shared.recordsBefore[standing] === undefined
        ? record
        : null;
    },
  };
}

/** The name of each of a table's columns, empty for one past the end of its header. */
export function columnNames(doc: CsvDocument) {
  const header = doc.values[doc.headerRecord] ?? [];
  return Array.from({ length: widthOf(doc) }, (_, i) => header[i] ?? "");
}

/**
 * Where the columns of a table named `before` are in a version of it named
 * `after`: by name, in order among those with the same one, or, when only its
 * name changed, in its place or alone between the columns that were beside it.
 * Null for a column that is gone or can't be told from another.
 */
function columnMoves(before: string[], after: string[]): CsvMoves["column"] {
  const placesBefore = placesOf(before);
  const placesAfter = placesOf(after);
  const byName = (column: number) => {
    const name = before[column] ?? "";
    const from = placesBefore.get(name) ?? [];
    const to = placesAfter.get(name) ?? [];
    return from.length === to.length ? to[from.indexOf(column)] : undefined;
  };
  /**
   * The one column with a new name between the two that were beside `column`.
   * The table's start counts as the one before its first column, but its end
   * as none, since that is where a column is usually added.
   */
  const betweenNeighbors = (column: number) => {
    const left = column === 0 ? -1 : byName(column - 1);
    const right = byName(column + 1);
    const renamed = after[(left ?? 0) + 1];
    return left !== undefined &&
      right === left + 2 &&
      renamed !== undefined &&
      !placesBefore.has(renamed)
      ? left + 1
      : null;
  };
  return (column) => {
    const named = byName(column);
    if (named !== undefined) {
      return named;
    }
    const name = before[column] ?? "";
    const standing = after[column];
    const isInPlace =
      standing === name
        ? after.length >= before.length
        : after.length === before.length &&
          standing !== undefined &&
          !placesBefore.has(standing);
    if (isInPlace) {
      return column;
    }
    return placesAfter.has(name) ? null : betweenNeighbors(column);
  };
}

/** The places of each name in a list, in order. */
function placesOf(names: string[]) {
  const places = new Map<string, number[]>();
  for (const [at, name] of names.entries()) {
    const same = places.get(name);
    if (same) {
      same.push(at);
    } else {
      places.set(name, [at]);
    }
  }
  return places;
}

/** How many of `sorted` are less than `value`. */
function countBelow(sorted: number[], value: number) {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sorted[middle] ?? 0) < value) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/** How many records two versions share, by their text, at the top and at the bottom. */
function sharedEnds(before: CsvDocument, after: CsvDocument) {
  const a = before.values.length;
  const b = after.values.length;
  let top = 0;
  while (
    top < a &&
    top < b &&
    recordKey(before, top) === recordKey(after, top)
  ) {
    top += 1;
  }
  let bottom = 0;
  while (
    bottom < a - top &&
    bottom < b - top &&
    recordKey(before, a - 1 - bottom) === recordKey(after, b - 1 - bottom)
  ) {
    bottom += 1;
  }
  return { bottom, top };
}

/** How many rows say each of `sayings` in their first `width` columns. */
function countRows(
  doc: CsvDocument,
  sayings: ReadonlySet<string>,
  width: number,
) {
  const counts = new Map<string, number>();
  for (const record of doc.rowRecords) {
    const said = saying(doc.values[record]?.slice(0, width));
    if (sayings.has(said)) {
      counts.set(said, (counts.get(said) ?? 0) + 1);
    }
  }
  return counts;
}

/** What a row says, for comparing two: its values, less the empty ones at its end. */
function saying(values: readonly string[] = []) {
  return JSON.stringify(
    values.slice(0, values.findLastIndex((value) => value !== "") + 1),
  );
}

/** The last line a record's text reaches, for a record with a line break inside a field. */
export function lastLineOf(doc: CsvDocument, record: number, first: number) {
  const { end, start } = recordSpan(doc, record);
  let line = first;
  const { text } = doc;
  for (let i = start; i < end; i += 1) {
    const c = text.codePointAt(i);
    if (c === LF || (c === CR && text.codePointAt(i + 1) !== LF)) {
      line += 1;
    }
  }
  return line;
}

/** The 1-based line a record starts on, counting line breaks inside quoted fields. */
export function lineOf(doc: CsvDocument, record: number) {
  const { start } = recordSpan(doc, record);
  let line = 1;
  const { text } = doc;
  for (let i = 0; i < start; i += 1) {
    const c = text.codePointAt(i);
    if (c === LF || (c === CR && text.codePointAt(i + 1) !== LF)) {
      line += 1;
    }
  }
  return line;
}

/**
 * Reads delimited text the way RFC 4180 does, the way Papa reads it for the
 * viewer: `"` quotes a field and `""` is a quote inside one, and a line ending
 * is `\r\n`, `\n` or `\r`. Text after a closing quote, before the delimiter,
 * is kept as part of the value rather than dropped, so nothing in the file
 * is invisible in the grid.
 */
export function parseCsv(text: string, delimiter: string): CsvDocument {
  const bom = text.codePointAt(0) === 0xfe_ff;
  const n = text.length;
  const delim = delimiter.codePointAt(0);
  const starts: number[] = [];
  const ends: number[] = [];
  const quoted: number[] = [];
  const recordField: number[] = [];
  const values: string[][] = [];
  let eol: CsvDocument["eol"] | null = null;
  let i = bom ? 1 : 0;

  while (i < n) {
    recordField.push(starts.length);
    const record: string[] = [];
    for (;;) {
      const start = i;
      let value: string;
      let isQuoted = 0;
      if (text.codePointAt(i) === QUOTE) {
        isQuoted = 1;
        let parts = "";
        let from = i + 1;
        for (;;) {
          const close = text.indexOf('"', from);
          if (close === -1) {
            // An unterminated quote runs to the end of the file.
            parts += text.slice(from);
            i = n;
            break;
          }
          parts += text.slice(from, close);
          if (text.codePointAt(close + 1) === QUOTE) {
            parts += '"';
            from = close + 2;
            continue;
          }
          i = close + 1;
          break;
        }
        // Anything between the closing quote and the delimiter.
        const tail = i;
        while (i < n) {
          const c = text.codePointAt(i);
          if (c === delim || c === LF || c === CR) {
            break;
          }
          i += 1;
        }
        value = tail === i ? parts : parts + text.slice(tail, i);
      } else {
        while (i < n) {
          const c = text.codePointAt(i);
          if (c === delim || c === LF || c === CR) {
            break;
          }
          i += 1;
        }
        value = text.slice(start, i);
      }
      starts.push(start);
      ends.push(i);
      quoted.push(isQuoted);
      record.push(value);
      if (i < n && text.codePointAt(i) === delim) {
        i += 1;
        continue;
      }
      break;
    }
    values.push(record);
    const c = text.codePointAt(i);
    if (c === CR && text.codePointAt(i + 1) === LF) {
      eol ??= "\r\n";
      i += 2;
    } else if (c === CR) {
      eol ??= "\r";
      i += 1;
    } else if (c === LF) {
      eol ??= "\n";
      i += 1;
    }
  }
  recordField.push(starts.length);

  const rowRecords: number[] = [];
  let headerRecord = -1;
  for (const [r, record] of values.entries()) {
    // Blank lines are not rows. A line of bare delimiters or a lone quoted
    // blank is one, though, unlike in Papa's `greedy` skip: they are what
    // inserting a row and clearing a row's only field write.
    if (
      record.length === 1 &&
      (record[0] ?? "").trim() === "" &&
      quoted[recordField[r] ?? 0] !== 1
    ) {
      continue;
    }
    if (headerRecord === -1) {
      headerRecord = r;
    } else {
      rowRecords.push(r);
    }
  }

  return {
    bom,
    delimiter,
    eol: eol ?? "\n",
    fieldEnd: Int32Array.from(ends),
    fieldQuoted: Uint8Array.from(quoted),
    fieldStart: Int32Array.from(starts),
    headerRecord,
    recordField: Int32Array.from(recordField),
    rowRecords,
    text,
    values,
  };
}

/** A record's text as written, the key that finds it again in another version of the file. */
export function recordKey(doc: CsvDocument, record: number) {
  const { end, start } = recordSpan(doc, record);
  return doc.text.slice(start, end);
}

/** A record as an edit names it. */
export function refTo(doc: CsvDocument, record: number): RecordRef {
  return {
    isHeader: record === doc.headerRecord,
    key: recordKey(doc, record),
    record,
  };
}

/** An edit's row restated for `after`, which is `before` with columns added. */
export function refWithColumns(
  ref: RecordRef,
  before: CsvDocument,
  after: CsvDocument,
): RecordRef {
  const at = locate(before, ref);
  return at?.exact ? refTo(after, at.record) : ref;
}

/**
 * Each of `records` in `before` as a row of `after` to edit: found by its text,
 * or by what it says in the columns both versions have. Null when it can't be
 * told from another row, or another of `before`'s rows stands in its place,
 * where an edit found by position would be made to the wrong row.
 */
export function findRows(
  before: CsvDocument,
  after: CsvDocument,
  records: number[],
): ReadonlyMap<number, null | RecordRef> {
  const refs = new Map<number, null | RecordRef>();
  let shared: null | ReturnType<typeof sharedRows> = null;
  for (const record of records) {
    const ref = refTo(before, record);
    if (before === after || ref.isHeader || locate(after, ref)?.exact) {
      refs.set(record, ref);
      continue;
    }
    shared ??= sharedRows(before, after);
    const said = shared.before.get(record) ?? "";
    const standing = shared.after.get(record);
    const matches = shared.recordsAfter[said] ?? [];
    const [match] = matches;
    if (
      match !== undefined &&
      matches.length === 1 &&
      shared.recordsBefore[said]?.length === 1
    ) {
      refs.set(record, refTo(after, match));
    } else if (standing === said) {
      refs.set(record, ref);
    } else {
      const isAnother =
        standing !== undefined && shared.recordsBefore[standing] !== undefined;
      refs.set(record, match !== undefined || isAnother ? null : ref);
    }
  }
  return refs;
}

/** What each row of two versions says in the columns both have, by record and back. */
function sharedRows(before: CsvDocument, after: CsvDocument) {
  const namesBefore = before.values[before.headerRecord] ?? [];
  const namesAfter = after.values[after.headerRecord] ?? [];
  const isSameHeader = isEqual(namesBefore, namesAfter);
  const pairs: { from: number; to: number }[] = [];
  for (let from = 0; from < widthOf(before); from += 1) {
    const name = namesBefore[from] ?? "";
    const to = isSameHeader ? from : namesAfter.indexOf(name);
    const isNamed =
      name !== "" &&
      to !== -1 &&
      namesBefore.indexOf(name) === namesBefore.lastIndexOf(name) &&
      to === namesAfter.lastIndexOf(name);
    if (isSameHeader || isNamed) {
      pairs.push({ from, to });
    }
  }
  const read = (doc: CsvDocument, side: "from" | "to") => {
    // With no column in both there is nothing to compare rows by.
    const records = pairs.length > 0 ? doc.rowRecords : [];
    const said = new Map(
      records.map((record) => [
        record,
        JSON.stringify(
          pairs.map((pair) => doc.values[record]?.[pair[side]] ?? ""),
        ),
      ]),
    );
    return { records: group(records, (r) => said.get(r) ?? ""), said };
  };
  const [from, to] = [read(before, "from"), read(after, "to")];
  return {
    after: to.said,
    before: from.said,
    recordsAfter: to.records,
    recordsBefore: from.records,
  };
}

/**
 * Makes the person's unsaved edits again on top of a version of the file
 * someone else wrote: the text that results, and the edits restated against
 * it.
 */
export function replayEdits(
  theirs: CsvDocument,
  edits: CsvEdit[],
): { doc: CsvDocument; edits: CsvEdit[]; notes: ReplayNotes } {
  const notes: ReplayNotes = { byPosition: 0, keptYours: 0, lost: 0 };
  let doc = theirs;
  const restated: CsvEdit[] = [];
  // Rows left in place because someone else changed them under a delete.
  const undeleted: string[] = [];
  for (const made of edits) {
    let edit = made;
    if (edit.kind === "restoreRows") {
      // Undoing a delete that was not made: neither is anything to do or report.
      const runs = edit.runs.map(({ above, rows }) => ({
        above,
        rows: rows.filter((row) => {
          const at = undeleted.indexOf(row);
          if (at !== -1) {
            undeleted.splice(at, 1);
            notes.lost -= 1;
          }
          return at === -1;
        }),
      }));
      edit = { ...edit, runs };
    }
    const applied = applyEdit(doc, edit, notes);
    if (!applied) {
      continue;
    }
    if (edit.kind === "deleteRows" && applied.edit.kind === "deleteRows") {
      const deleted = new Set(applied.edit.refs.map(({ key }) => key));
      undeleted.push(
        ...edit.refs.flatMap(({ key }) => (deleted.has(key) ? [] : [key])),
      );
    }
    restated.push(applied.edit);
    if (applied.text !== doc.text) {
      doc = parseCsv(applied.text, doc.delimiter);
    }
  }
  return { doc, edits: restated, notes };
}

/** A new last column: its name on the header, an empty field on every other row. */
export function spliceAddColumn(doc: CsvDocument, name: string): Splice[] {
  const width = widthOf(doc);
  const splices: Splice[] = [];
  const records = [doc.headerRecord, ...doc.rowRecords];
  for (const record of records) {
    if (record < 0) {
      continue;
    }
    const first = doc.recordField[record] ?? 0;
    const count = (doc.recordField[record + 1] ?? first) - first;
    const { end } = recordSpan(doc, record);
    splices.push({
      from: end,
      insert:
        doc.delimiter.repeat(width - count + 1) +
        (record === doc.headerRecord ? encodeField(doc, name, false) : ""),
      to: end,
    });
  }
  return splices;
}

/**
 * Sets fields of one record, by column: a splice of exactly each one's span,
 * and one for all those past the end of a short record, with the delimiters
 * that put each in its column.
 */
export function spliceCells(
  doc: CsvDocument,
  record: number,
  values: ReadonlyMap<number, string>,
): Splice[] {
  const first = doc.recordField[record] ?? 0;
  const count = (doc.recordField[record + 1] ?? first) - first;
  const splices: Splice[] = [];
  let added = "";
  let width = count;
  for (const [column, value] of [...values].toSorted(([a], [b]) => a - b)) {
    if (column >= count) {
      added +=
        doc.delimiter.repeat(column - width + 1) +
        encodeField(doc, value, columnAllQuoted(doc, column));
      width = column + 1;
      continue;
    }
    const field = first + column;
    const quote =
      doc.fieldQuoted[field] === 1 ||
      columnAllQuoted(doc, column) ||
      // Unquoted, a blank in a row's only field would leave a blank line,
      // which is not a row.
      (count === 1 && value.trim() === "");
    splices.push({
      from: doc.fieldStart[field] ?? 0,
      insert: encodeField(doc, value, quote),
      to: doc.fieldEnd[field] ?? 0,
    });
  }
  if (added) {
    const { end } = recordSpan(doc, record);
    splices.push({ from: end, insert: added, to: end });
  }
  return splices;
}

// ---------------------------------------------------------------- edits

/**
 * Removes records and one line ending with each: its own, or, for a run that
 * ends the file with no trailing newline, the one before the run, so the file
 * keeps or lacks a trailing newline as it did.
 */
export function spliceDeleteRows(
  doc: CsvDocument,
  records: number[],
): Splice[] {
  const sorted = [...new Set(records)].toSorted((a, b) => a - b);
  const last = doc.values.length - 1;
  const trailing = recordSpan(doc, last).end < doc.text.length;
  const splices: Splice[] = [];
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === (sorted[j] ?? 0) + 1) {
      j += 1;
    }
    const first = sorted[i] ?? 0;
    const end = sorted[j] ?? 0;
    const { start } = recordSpan(doc, first);
    if (end < last) {
      splices.push({
        from: start,
        insert: "",
        to: doc.fieldStart[doc.recordField[end + 1] ?? 0] ?? start,
      });
    } else if (trailing || first === 0) {
      splices.push({ from: start, insert: "", to: doc.text.length });
    } else {
      splices.push({
        from: recordSpan(doc, first - 1).end,
        insert: "",
        to: doc.text.length,
      });
    }
    i = j + 1;
  }
  return splices;
}

/** Takes out one column after the first, from every row that reaches it. */
function spliceDropColumn(doc: CsvDocument, column: number): Splice[] {
  return [doc.headerRecord, ...doc.rowRecords].flatMap((record) => {
    const first = doc.recordField[record] ?? 0;
    const count = (doc.recordField[record + 1] ?? first) - first;
    if (column >= count) {
      return [];
    }
    const from = doc.fieldEnd[first + column - 1] ?? 0;
    const to = doc.fieldEnd[first + column] ?? from;
    // A blank left as the row's only field is quoted, as `spliceCells` does.
    return count === 2 && from === doc.fieldStart[first]
      ? [{ from, insert: '""', to }]
      : [{ from, insert: "", to }];
  });
}

/** An empty record as wide as the table, next to `record`: delimiters, or quotes in a table of one column. */
export function spliceInsertRow(
  doc: CsvDocument,
  record: number,
  where: "above" | "below",
): Splice {
  const blank = doc.delimiter.repeat(Math.max(widthOf(doc) - 1, 0)) || '""';
  const { end, start } = recordSpan(doc, record);
  return where === "above"
    ? { from: start, insert: blank + doc.eol, to: start }
    : { from: end, insert: doc.eol + blank, to: end };
}

/** The widest record, which is how many columns the grid shows. */
export function widthOf(doc: CsvDocument) {
  let width = 0;
  for (const record of doc.values) {
    width = Math.max(width, record.length);
  }
  return width;
}

/** Whether every field the column has below the header is written quoted. */
function columnAllQuoted(doc: CsvDocument, column: number) {
  let seen = 0;
  for (const record of doc.rowRecords) {
    const first = doc.recordField[record] ?? 0;
    const count = (doc.recordField[record + 1] ?? first) - first;
    if (column >= count) {
      continue;
    }
    if (!doc.fieldQuoted[first + column]) {
      return false;
    }
    seen += 1;
  }
  return seen > 0;
}

/**
 * A value as a field of this file: quoted only when it has to be (it holds the
 * delimiter, a quote or a line break) or when the field or its column already
 * is, and with any line break in it written as the file writes its own.
 */
function encodeField(doc: CsvDocument, value: string, forceQuote: boolean) {
  const text = value.replaceAll(/\r\n|\r|\n/g, doc.eol);
  const needs =
    text.includes(doc.delimiter) ||
    text.includes('"') ||
    text.includes("\n") ||
    text.includes("\r");
  return needs || forceQuote ? `"${text.replaceAll('"', '""')}"` : text;
}

/** A row of values as this file writes them, quoted where a lone blank would leave a blank line. */
function encodeRow(doc: CsvDocument, values: string[]) {
  return values
    .map((value, column) =>
      encodeField(
        doc,
        value,
        columnAllQuoted(doc, column) ||
          (values.length === 1 && value.trim() === ""),
      ),
    )
    .join(doc.delimiter);
}

/** The record of the table's last row, or of its header when it has none. */
function lastRowOf(doc: CsvDocument) {
  return doc.rowRecords.at(-1) ?? doc.headerRecord;
}

/** Where an added column now is, or null when it is gone or has something in it. */
function findEmptyColumn(
  doc: CsvDocument,
  { column, name }: { column: number; name: string },
) {
  const header = doc.values[doc.headerRecord] ?? [];
  const at = header[column] === name ? column : header.lastIndexOf(name);
  return at < 1 || doc.rowRecords.some((record) => doc.values[record]?.[at])
    ? null
    : at;
}

/**
 * Finds an edited record in another version of the file: where it was, if the
 * text there is unchanged; wherever that text now is, nearest first; else by
 * position, which the notes count.
 */
function locate(
  doc: CsvDocument,
  ref: RecordRef,
): null | { exact: boolean; record: number } {
  if (ref.isHeader) {
    const record = doc.headerRecord;
    return record === -1 ? null : { exact: true, record };
  }
  const records = doc.values.length;
  if (ref.record < records && recordKey(doc, ref.record) === ref.key) {
    return { exact: true, record: ref.record };
  }
  for (let distance = 1; distance < records; distance += 1) {
    const below = ref.record + distance;
    const above = ref.record - distance;
    if (below >= records && above < 0) {
      break;
    }
    if (below < records && recordKey(doc, below) === ref.key) {
      return { exact: true, record: below };
    }
    if (above >= 0 && above < records && recordKey(doc, above) === ref.key) {
      return { exact: true, record: above };
    }
  }
  if (ref.record < records && ref.record !== doc.headerRecord) {
    return { exact: false, record: ref.record };
  }
  return null;
}

/** Where a record's text sits in the file, line ending excluded. */
function recordSpan(doc: CsvDocument, record: number) {
  const first = doc.recordField[record] ?? 0;
  const last = (doc.recordField[record + 1] ?? first + 1) - 1;
  return { end: doc.fieldEnd[last] ?? 0, start: doc.fieldStart[first] ?? 0 };
}
