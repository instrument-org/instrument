/**
 * Saving a workbook the person edited in its tab without losing what the
 * engine does not model.
 *
 * The engine (Duke sheets, behind react-xlsx) saves by rebuilding the whole
 * package from its own model, which drops pivot tables, macros, links to other
 * workbooks, printer settings and more. So a save starts from the file's own
 * bytes and rewrites only the cells that changed in its worksheet XML, leaving
 * every other part as it was. A merge, a cell's format and a table's column
 * names are written the same way. Only for an edit past those (a chart moved)
 * does the engine's rebuild go to disk, and then only if it loses nothing the
 * original had.
 *
 * What changed is found by comparing two rebuilds: the original's and the
 * edited workbook's, both read back through the engine, so the differences
 * the rebuild itself makes (fonts, theme colors) never count as edits. Undoing
 * every edit leaves no difference, and the original's bytes are saved as they
 * were.
 *
 * The cell rewrite follows react-xlsx's own `saveCellChanges`
 * (packages/react-xlsx/src/cell-package.ts in extend-hq/react-xlsx, MIT,
 * Copyright (c) Extend), which the released package does not yet carry.
 */
import { type getSheetsWasmModule } from "@extend-ai/react-xlsx/internal";
import {
  type Document,
  DOMParser,
  Element,
  XMLSerializer,
} from "@xmldom/xmldom";
import {
  configure,
  type FileEntry,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipReader,
  ZipWriter,
} from "@zip.js/zip.js";

import { group, isEqual } from "radashi";

import { calculateWorkbook } from "./xlsx-calculate";
import { cellName, withWholeReferences } from "./xlsx-formulas";
import { encodeXml, forEngine, mapFormulas } from "./xlsx-package";

// zip.js starts its workers from a blob URL the renderer's CSP refuses
// (archive.ts), so it inflates on the calling thread.
configure({ useWebWorkers: false });

export type SheetsEngine = Awaited<ReturnType<typeof getSheetsWasmModule>>;
type Workbook = InstanceType<SheetsEngine["Workbook"]>;
type Worksheet = ReturnType<Workbook["getSheet"]>;

/** What a save of an edited workbook comes to. */
export type WorkbookSave =
  /** Nothing differs from the original; these are its bytes, as they were. */
  | { bytes: Uint8Array; kind: "original" }
  /** The original with only the changed cells rewritten. */
  | { bytes: Uint8Array; kind: "cells" }
  /** The engine's rebuild, which keeps everything the original had. */
  | { bytes: Uint8Array; kind: "whole" }
  /** The edit needs the rebuild, and the rebuild would lose these. */
  | { kind: "refused"; loses: string[] }
  /** The edit changes a sheet protected against it, which Excel would not allow. */
  | { kind: "protected"; sheet: string };

/** A cell that differs, by what about it differs. */
type CellChange = {
  /** The cached result of a formula that did not change. */
  cache?: boolean;
  col: number;
  content?: boolean;
  fill?: boolean;
  numberFormat?: boolean;
  /** The rest of its format: font, borders, alignment. */
  rest?: boolean;
  row: number;
};

/** What differs on one sheet, all of which can be written into its original XML. */
type SheetChange = {
  cells: CellChange[];
  /** The sheet's merged cells, where they differ. */
  merges?: string[];
};

/** Why the rebuild has to be used: an edit the cell rewrite can't carry. */
class NeedsRebuild extends Error {}

/** An edit no save can carry without losing these. */
class Unsavable extends Error {
  loses: string[];
  constructor(loses: string[]) {
    super(`Loses ${loses.join(", ")}`);
    this.loses = loses;
  }
}

/** The original workbook read back through the engine's rebuild, for comparing edits against. */
export type SaveBaseline = {
  /** How a cell with no format of its own reads after a rebuild gives it one. */
  defaultStyle: CellStyle;
  original: Uint8Array;
  rebuilt: Workbook;
  /** `rebuilt` as the bytes it was read from, the shape the viewer hands an edited workbook over in. */
  rebuiltBytes: Uint8Array;
  /** Where the original's rebuild has cells, by sheet. */
  sites: CellSites;
};

type Site = { col: number; row: number };

/** The cells a rebuild writes, by sheet name; undefined for a sheet whose cells can't all be placed. */
type CellSites = Map<string, Site[] | undefined>;

/**
 * Where a rebuild has a `<c>` (a value, a formula or a format), read from
 * its worksheet XML, so a comparison visits those cells rather than every
 * cell of the used range, which one far formatted cell makes millions.
 */
async function cellSites(bytes: Uint8Array): Promise<CellSites> {
  const archive = await readArchive(bytes);
  const sites: CellSites = new Map();
  for (const [sheet, path] of sheetPaths(archive)) {
    const xml = text(archive.parts.get(path)) ?? "";
    const found: Site[] = [];
    let elements = 0;
    for (const match of xml.matchAll(/<c\b([^>]*)>/g)) {
      elements++;
      const at = parseCellName(
        /\sr="([A-Z]+\d+)"/.exec(match[1] ?? "")?.[1] ?? "",
      );
      if (at) {
        found.push(at);
      }
    }
    sites.set(sheet, found.length === elements ? found : undefined);
  }
  return sites;
}

/**
 * Reads the original once, for every save of the session: its rebuild through
 * the engine, calculated as the viewer calculates it.
 */
export async function readBaseline(
  engine: SheetsEngine,
  original: Uint8Array,
): Promise<SaveBaseline> {
  const read = engine.Workbook.fromBytes(await forEngine(original));
  try {
    const bytes = read.saveXlsxBytes();
    const rebuilt = engine.Workbook.fromBytes(bytes);
    calculateWorkbook(rebuilt);
    return {
      defaultStyle: defaultStyle(engine, bytes),
      original,
      rebuilt,
      rebuiltBytes: bytes,
      sites: await cellSites(bytes),
    };
  } finally {
    read.free();
  }
}

/**
 * A cell with no format of its own reads as no style at all, and the same
 * cell once an edit gives it a fill or a number format reads as the
 * workbook's default format spelled out with that change. That default, read
 * from a scratch copy that gives an empty cell a fill and is rebuilt, with
 * the fill left out.
 */
function defaultStyle(engine: SheetsEngine, bytes: Uint8Array): CellStyle {
  const scratch = engine.Workbook.fromBytes(bytes);
  try {
    const sheet = scratch.getSheet(0);
    const [, , lastRow = 0] =
      (sheet.usedRange() as number[] | null | undefined) ?? [];
    const row = lastRow + 2;
    sheet.setCellStyleAt(row, 0, {
      fill: { color: { hex: "FF0000" }, fillType: "solid" },
    });
    sheet.free();
    const written = engine.Workbook.fromBytes(scratch.saveXlsxBytes());
    try {
      const style = (written.getSheet(0).getCellStyleAt(row, 0) ??
        {}) as CellStyle;
      const { fill: _fill, numberFormat: _format, ...rest } = style;
      return rest;
    } finally {
      written.free();
    }
  } finally {
    scratch.free();
  }
}

/**
 * The bytes to save for `edited`, the engine's rebuild of the workbook as the
 * person left it (the viewer's `getXlsxBytes`).
 */
export async function saveWorkbook(
  engine: SheetsEngine,
  baseline: SaveBaseline,
  edited: Uint8Array,
): Promise<WorkbookSave> {
  const sites = await cellSites(edited);
  const workbook = engine.Workbook.fromBytes(edited);
  try {
    calculateWorkbook(workbook);
    let changes: Map<number, SheetChange>;
    try {
      changes = workbookChanges(baseline, workbook, sites);
    } catch (error) {
      if (!(error instanceof NeedsRebuild)) {
        throw error;
      }
      const locked = editedProtectedSheet(baseline, workbook, sites);
      return locked === undefined
        ? await wholeSave(baseline, workbook, edited)
        : { kind: "protected", sheet: locked };
    }
    if (changes.size === 0) {
      return { bytes: baseline.original, kind: "original" };
    }
    const locked = lockedChange(workbook, changes);
    if (locked !== undefined) {
      return { kind: "protected", sheet: locked };
    }
    try {
      return {
        bytes: await patchCells(baseline, workbook, changes),
        kind: "cells",
      };
    } catch (error) {
      if (!(error instanceof NeedsRebuild)) {
        throw error;
      }
      return await wholeSave(baseline, workbook, edited);
    }
  } catch (error) {
    if (error instanceof Unsavable) {
      return { kind: "refused", loses: error.loses };
    }
    throw error;
  } finally {
    workbook.free();
  }
}

async function wholeSave(
  { original, rebuilt }: SaveBaseline,
  workbook: Workbook,
  edited: Uint8Array,
): Promise<WorkbookSave> {
  const bytes = await withDocumentProperties(
    original,
    await withRenamedColumns(
      await withFormulasAsWritten(edited),
      rebuilt,
      workbook,
    ),
  );
  const loses = await rebuildLosses(original, bytes);
  return loses.length > 0
    ? { kind: "refused", loses }
    : { bytes, kind: "whole" };
}

/** The rebuild with whole columns and rows in its formulas and names written as such. */
async function withFormulasAsWritten(rebuilt: Uint8Array) {
  const archive = await readArchive(rebuilt);
  const written = new Map<string, Uint8Array>();
  for (const [name, bytes] of archive.parts) {
    if (!/\/worksheets\/[^/]+\.xml$|(?:^|\/)workbook\.xml$/.test(name)) {
      continue;
    }
    const xml = text(bytes) ?? "";
    const whole = mapFormulas(xml, withWholeReferences);
    if (whole !== xml) {
      written.set(name, new TextEncoder().encode(whole));
    }
  }
  return written.size === 0 ? rebuilt : writeArchive(archive, written);
}

/** The rebuild with its tables' column names as their header cells are now, which the engine leaves as they were. */
async function withRenamedColumns(
  edited: Uint8Array,
  before: Workbook,
  after: Workbook,
) {
  const archive = await readArchive(edited);
  const written = new Map<string, Uint8Array>();
  for (const [sheet, path] of workbookParts(archive).sheets) {
    const at = [before, after].map((book) => book.sheetNames.indexOf(sheet));
    if (at.includes(-1)) {
      continue;
    }
    const was = before.getSheet(at[0] ?? 0);
    const now = after.getSheet(at[1] ?? 0);
    try {
      renameColumns(archive, path, columnRenames(was, now), written);
    } finally {
      was.free();
      now.free();
    }
  }
  return written.size === 0 ? edited : writeArchive(archive, written);
}

/**
 * The rebuild with the original's document properties (title, author,
 * company, custom fields) put back: the rebuild leaves those parts out, and
 * they are whole parts nothing else in the package points into.
 */
async function withDocumentProperties(
  original: Uint8Array,
  rebuilt: Uint8Array,
) {
  const [before, after] = await Promise.all([
    readArchive(original),
    readArchive(rebuilt),
  ]);
  const rels = text(before.parts.get("_rels/.rels")) ?? "";
  let keptRels = text(after.parts.get("_rels/.rels"));
  let types = text(after.parts.get("[Content_Types].xml"));
  if (keptRels === undefined || types === undefined) {
    return rebuilt;
  }
  const originalTypes = text(before.parts.get("[Content_Types].xml")) ?? "";
  const written = new Map<string, Uint8Array | undefined>();
  for (const link of rels.match(/<Relationship\b[^>]*\/>/g) ?? []) {
    const target = /\sTarget="\/?(docProps\/[^"]+)"/.exec(link)?.[1];
    const bytes = target && before.parts.get(target);
    if (!target || !bytes || after.parts.has(target)) {
      continue;
    }
    written.set(target, bytes);
    let id = /\sId="([^"]*)"/.exec(link)?.[1] ?? "rId";
    while (keptRels.includes(`Id="${id}"`)) {
      id = `${id}x`;
    }
    keptRels = keptRels.replace(
      "</Relationships>",
      `${link.replace(/\sId="[^"]*"/, ` Id="${id}"`)}</Relationships>`,
    );
    const override = new RegExp(
      `<Override\\b[^>]*\\sPartName="/${escapeRegExp(target)}"[^>]*/>`,
    ).exec(originalTypes)?.[0];
    if (override && !types.includes(`PartName="/${target}"`)) {
      types = types.replace("</Types>", `${override}</Types>`);
    }
  }
  if (written.size === 0) {
    return rebuilt;
  }
  written.set("_rels/.rels", new TextEncoder().encode(keptRels));
  written.set("[Content_Types].xml", new TextEncoder().encode(types));
  return writeArchive(after, written);
}

// ---------------------------------------------------------------- carrying edits over

/**
 * The bytes to save for `file` with one edit made to it that was made to
 * another state of the workbook: what the cells of `after` have that those
 * of `before` (both as the viewer hands them over) do not. Only cells are
 * carried: an edit of anything else is `not-cells`, and one to a sheet `file`
 * doesn't have is `uncarried`. With `onlyUnchanged`, for a file something else wrote, a cell
 * whose content in `file` isn't what the edit replaced makes the whole edit
 * `uncarried`, since it may no longer be the cell the person meant.
 */
export async function carryEdit(
  engine: SheetsEngine,
  file: Uint8Array,
  {
    after,
    before,
    defaultStyle: fallback,
    onlyUnchanged,
  }: {
    after: Uint8Array;
    before: Uint8Array;
    defaultStyle: CellStyle;
    onlyUnchanged: boolean;
  },
): Promise<WorkbookSave | { kind: "not-cells" } | { kind: "uncarried" }> {
  const [sitesBefore, sitesAfter, target] = await Promise.all([
    cellSites(before),
    cellSites(after),
    readBaseline(engine, file),
  ]);
  const books: Workbook[] = [target.rebuilt];
  const read = (bytes: Uint8Array) => {
    const book = engine.Workbook.fromBytes(bytes);
    books.push(book);
    return book;
  };
  try {
    const was = read(before);
    const now = read(after);
    const edited = read(target.rebuiltBytes);
    calculateWorkbook(was);
    calculateWorkbook(now);
    if (
      JSON.stringify(was.sheetNames) !== JSON.stringify(now.sheetNames) ||
      was.chartsheetCount !== now.chartsheetCount ||
      JSON.stringify(was.namedRanges) !== JSON.stringify(now.namedRanges)
    ) {
      return { kind: "not-cells" };
    }
    for (let index = 0; index < was.sheetCount; index++) {
      const a = was.getSheet(index);
      const b = now.getSheet(index);
      try {
        if (
          sheetShape(a) !== sheetShape(b) ||
          !isEqual(mergesOf(a), mergesOf(b))
        ) {
          return { kind: "not-cells" };
        }
        const cells = sheetChanges(
          a,
          b,
          fallback,
          sitesOf(sitesBefore, sitesAfter, b.name),
        ).filter(isEdit);
        if (cells.length === 0) {
          continue;
        }
        const at = edited.sheetNames.indexOf(b.name);
        if (at === -1) {
          return { kind: "uncarried" };
        }
        const found = target.rebuilt.getSheet(at);
        const to = edited.getSheet(at);
        try {
          for (const cell of cells) {
            if (onlyUnchanged && !sameContent(a, found, cell)) {
              return { kind: "uncarried" };
            }
            copyCell(b, to, cell, fallback);
          }
        } finally {
          found.free();
          to.free();
        }
      } finally {
        a.free();
        b.free();
      }
    }
    return await saveWorkbook(engine, target, edited.saveXlsxBytes());
  } finally {
    for (const book of books) {
      book.free();
    }
  }
}

/** Whether a cell has the same formula in both sheets, or the same value where it has none. */
function sameContent(a: Worksheet, b: Worksheet, { col, row }: Site) {
  const one = readCell(a, row, col, {});
  const other = readCell(b, row, col, {});
  return (
    one.formula === other.formula &&
    (one.formula !== "" || one.value === other.value)
  );
}

/** Gives a cell of `to` what `change` says differs of the same cell of `from`. */
function copyCell(
  from: Worksheet,
  to: Worksheet,
  change: CellChange,
  fallback: CellStyle,
) {
  const { col, row } = change;
  if (change.content) {
    const formula = from.getFormulaAt(row, col);
    if (formula) {
      to.setFormula(cellName(row, col), formula);
    } else {
      to.restoreValueSnapshotAt(row, col, from.getValueSnapshotAt(row, col));
    }
  }
  const style = (from.getCellStyleAt(row, col) ?? fallback) as CellStyle;
  const { fill, numberFormat, ...rest } = style;
  if (change.fill || change.numberFormat || change.rest) {
    to.setCellStyleAt(row, col, {
      ...(change.fill && { fill: fill ?? { fillType: "none" } }),
      ...(change.numberFormat && {
        numberFormat: numberFormat ?? { formatString: "General" },
      }),
      ...(change.rest && rest),
    });
  }
}

// ---------------------------------------------------------------- protection

type SheetProtection = { formatCells?: boolean; protected?: boolean };

function protectionOf(sheet: Worksheet) {
  try {
    const protection = sheet.protection as SheetProtection | null | undefined;
    return protection?.protected ? protection : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The name of a protected sheet a cell change touches where Excel would not
 * let it: a locked cell's value or formula, or any cell's format unless the
 * protection allows formatting. A formula's refreshed result is no edit.
 */
function lockedChange(workbook: Workbook, changes: Map<number, SheetChange>) {
  for (const [index, { cells, merges }] of changes) {
    const sheet = workbook.getSheet(index);
    try {
      const protection = protectionOf(sheet);
      if (!protection) {
        continue;
      }
      if (merges) {
        return sheet.name;
      }
      for (const cell of cells) {
        const style = sheet.getCellStyleAt(cell.row, cell.col) as
          | { protection?: { locked?: boolean } }
          | null
          | undefined;
        if (
          (cell.content && style?.protection?.locked !== false) ||
          ((cell.fill || cell.numberFormat || cell.rest) &&
            !protection.formatCells)
        ) {
          return sheet.name;
        }
      }
    } finally {
      sheet.free();
    }
  }
  return undefined;
}

/** The name of a protected sheet that differs at all, for an edit only the rebuild can save. */
function editedProtectedSheet(
  baseline: SaveBaseline,
  after: Workbook,
  sites: CellSites,
) {
  const count = Math.min(baseline.rebuilt.sheetCount, after.sheetCount);
  for (let index = 0; index < count; index++) {
    const a = baseline.rebuilt.getSheet(index);
    const b = after.getSheet(index);
    try {
      if (!protectionOf(a) && !protectionOf(b)) {
        continue;
      }
      if (
        sheetShape(a) !== sheetShape(b) ||
        !isEqual(mergesOf(a), mergesOf(b)) ||
        sheetChanges(
          a,
          b,
          baseline.defaultStyle,
          sitesOf(baseline.sites, sites, b.name),
        ).some(isEdit)
      ) {
        return b.name;
      }
    } finally {
      a.free();
      b.free();
    }
  }
  return undefined;
}

// ---------------------------------------------------------------- comparing

/**
 * The cells and merges that differ between two rebuilds, by sheet index.
 * Throws `NeedsRebuild` for any difference a cell rewrite can't carry.
 */
function workbookChanges(
  baseline: SaveBaseline,
  after: Workbook,
  sites: CellSites,
) {
  const before = baseline.rebuilt;
  if (
    JSON.stringify(before.sheetNames) !== JSON.stringify(after.sheetNames) ||
    before.chartsheetCount !== after.chartsheetCount ||
    JSON.stringify(before.namedRanges) !== JSON.stringify(after.namedRanges)
  ) {
    throw new NeedsRebuild();
  }
  const changes = new Map<number, SheetChange>();
  for (let index = 0; index < before.sheetCount; index++) {
    const a = before.getSheet(index);
    const b = after.getSheet(index);
    try {
      if (sheetShape(a) !== sheetShape(b)) {
        throw new NeedsRebuild();
      }
      const cells = sheetChanges(
        a,
        b,
        baseline.defaultStyle,
        sitesOf(baseline.sites, sites, b.name),
      );
      const merges = mergesOf(b);
      const isMerged = !isEqual(mergesOf(a), merges);
      if (cells.length > 0 || isMerged) {
        changes.set(index, { cells, ...(isMerged && { merges }) });
      }
    } finally {
      a.free();
      b.free();
    }
  }
  return changes;
}

/** Whether a cell differs by an edit: a formula's refreshed result is none. */
function isEdit(cell: CellChange) {
  return Boolean(cell.content || cell.fill || cell.numberFormat || cell.rest);
}

/** A sheet's merged cells as ranges. */
function mergesOf(sheet: Worksheet) {
  const regions = sheet.mergedRegions as { range: string }[] | null | undefined;
  return (regions ?? []).map(({ range }) => range);
}

/**
 * Everything about a sheet besides its cells and merges that an edit can
 * change: a difference here is an edit the cell rewrite can't carry. Column widths and
 * row heights are left out, since resizing is how a sheet is read, as it is
 * in the read-only view, and is not saved.
 */
function sheetShape(sheet: Worksheet) {
  const read = (get: () => unknown) => {
    try {
      return get();
    } catch {
      return "unreadable";
    }
  };
  return JSON.stringify([
    read(() => sheet.name),
    read(() => Array.from(sheet.hiddenRows)),
    read(() => Array.from(sheet.hiddenColumns)),
    read(() => sheet.freezePanes),
    read(() => sheet.conditionalFormats),
    read(() => sheet.dataValidations),
    read(() => sheet.hyperlinks),
    read(() => sheet.comments),
    read(() => sheet.autoFilter),
    read(() => sheet.tables),
    read(() => sheet.drawings),
  ]);
}

type CellStyle = {
  alignment?: Record<string, unknown>;
  border?: unknown;
  fill?: unknown;
  font?: unknown;
  numberFormat?: { formatString?: string };
  protection?: unknown;
};

type CellRead = {
  fill: string;
  formula: string;
  numberFormat: string;
  rest: string;
  value: string;
};

/** A cell's formula as the file has it, whole columns and rows written as such. */
function formulaAt(sheet: Worksheet, row: number, col: number) {
  const formula = sheet.getFormulaAt(row, col);
  return formula && withWholeReferences(formula);
}

function readCell(
  sheet: Worksheet,
  row: number,
  col: number,
  fallback: CellStyle,
): CellRead {
  const value = sheet.getCellAt(row, col);
  let text: string;
  try {
    text = value.is_empty
      ? ""
      : `${value.is_boolean ? "b" : value.is_error ? "e" : value.is_text ? "s" : "n"}:${value.toString()}`;
  } finally {
    value.free();
  }
  const style = (sheet.getCellStyleAt(row, col) ?? fallback) as CellStyle;
  const { fill, numberFormat, ...rest } = style;
  const plain = !fill || (fill as { fillType?: string }).fillType === "none";
  return {
    fill: plain ? "none" : JSON.stringify(fill),
    formula: formulaAt(sheet, row, col) ?? "",
    numberFormat: numberFormat?.formatString ?? "General",
    rest: JSON.stringify(rest),
    value: text,
  };
}

const isErrorRead = (value: string) => value.startsWith("e:");

/**
 * Both rebuilds' cells of one sheet, each once and in reading order, the
 * original's included so a cleared cell is compared; undefined when either
 * can't be read.
 */
function sitesOf(before: CellSites, after: CellSites, sheet: string) {
  const a = before.get(sheet);
  const b = after.get(sheet);
  if (!a || !b) {
    return undefined;
  }
  const unique = new Map(
    [...a, ...b].map((site) => [`${site.row}:${site.col}`, site]),
  );
  return [...unique.values()].sort((x, y) => x.row - y.row || x.col - y.col);
}

/** Every cell in either sheet's used range, for a sheet whose cells aren't known. */
function usedSites(before: Worksheet, after: Worksheet) {
  const extent = (sheet: Worksheet) =>
    sheet.usedRange() as [number, number, number, number] | null | undefined;
  const a = extent(before);
  const b = extent(after);
  const sites: Site[] = [];
  if (!a && !b) {
    return sites;
  }
  const [r0, c0, r1, c1] = [
    Math.min(a?.[0] ?? Infinity, b?.[0] ?? Infinity),
    Math.min(a?.[1] ?? Infinity, b?.[1] ?? Infinity),
    Math.max(a?.[2] ?? -1, b?.[2] ?? -1),
    Math.max(a?.[3] ?? -1, b?.[3] ?? -1),
  ];
  for (let row = r0; row <= r1; row++) {
    for (let col = c0; col <= c1; col++) {
      sites.push({ col, row });
    }
  }
  return sites;
}

/** Each cell at `sites` (or, when those aren't known, in either sheet's used range) that differs, by what differs. */
function sheetChanges(
  before: Worksheet,
  after: Worksheet,
  fallback: CellStyle,
  sites: Site[] | undefined,
) {
  const changes: CellChange[] = [];
  for (const { col, row } of sites ?? usedSites(before, after)) {
    const was = readCell(before, row, col, fallback);
    const now = readCell(after, row, col, fallback);
    const change: CellChange = { col, row };
    if (now.rest !== was.rest) {
      change.rest = true;
    }
    if (now.formula !== was.formula) {
      change.content = true;
    } else if (now.value !== was.value) {
      if (now.formula) {
        // One error in place of another is the engine's to have failed at
        // twice, and the file may have the result Excel gave it.
        change.cache = !(isErrorRead(was.value) && isErrorRead(now.value));
      } else {
        change.content = true;
      }
    }
    if (now.fill !== was.fill) {
      change.fill = true;
    }
    if (now.numberFormat !== was.numberFormat) {
      change.numberFormat = true;
    }
    if (change.cache || isEdit(change)) {
      changes.push(change);
    }
  }
  return changes;
}

// ---------------------------------------------------------------- the package

type Archive = { entries: FileEntry[]; parts: Map<string, Uint8Array> };

async function readArchive(bytes: Uint8Array): Promise<Archive> {
  const reader = new ZipReader(new Uint8ArrayReader(bytes));
  try {
    const entries = (await reader.getEntries()).filter(
      (entry): entry is FileEntry => !entry.directory,
    );
    const parts = new Map<string, Uint8Array>();
    for (const entry of entries) {
      parts.set(entry.filename, await entry.getData(new Uint8ArrayWriter()));
    }
    return { entries, parts };
  } finally {
    await reader.close();
  }
}

/** The package again, in its own order, with `parts` as they are now; a part set to undefined is left out. */
async function writeArchive(
  archive: Archive,
  parts: Map<string, Uint8Array | undefined>,
) {
  const writer = new ZipWriter(new Uint8ArrayWriter());
  for (const entry of archive.entries) {
    const data = parts.has(entry.filename)
      ? parts.get(entry.filename)
      : archive.parts.get(entry.filename);
    if (data) {
      await writer.add(entry.filename, new Uint8ArrayReader(data), {
        lastModDate: entry.lastModDate,
      });
    }
  }
  const present = new Set(archive.entries.map((entry) => entry.filename));
  for (const [name, data] of parts) {
    if (data && !present.has(name)) {
      await writer.add(name, new Uint8ArrayReader(data));
    }
  }
  return writer.close();
}

const text = (bytes: Uint8Array | undefined) =>
  bytes ? new TextDecoder().decode(bytes) : undefined;

function parseXml(source: string) {
  return new DOMParser().parseFromString(source, "text/xml");
}

/** A part's root element; a part with none can't be rewritten in place. */
function rootOf(document: Document): Element {
  const root = document.documentElement;
  if (!root) {
    throw new NeedsRebuild();
  }
  return root;
}

function serializeXml(document: Document) {
  return new TextEncoder().encode(
    new XMLSerializer().serializeToString(document),
  );
}

function children(parent: Element, name?: string) {
  const found: Element[] = [];
  for (const node of Array.from(parent.childNodes)) {
    if (
      node instanceof Element &&
      (name === undefined || node.localName === name)
    ) {
      found.push(node);
    }
  }
  return found;
}

const child = (parent: Element, name: string) => children(parent, name)[0];

function removeNode(node: Element | undefined) {
  node?.parentNode?.removeChild(node);
}

function insert(
  parent: Element,
  name: string,
  before: Element | null = null,
): Element {
  const qualified = parent.prefix ? `${parent.prefix}:${name}` : name;
  const document = parent.ownerDocument;
  if (!document) {
    throw new NeedsRebuild();
  }
  const element = document.createElementNS(parent.namespaceURI, qualified);
  parent.insertBefore(element, before);
  return element;
}

/** `target` from a relationship in the part at `from`, as a path in the package. */
function resolveTarget(from: string, target: string) {
  if (target.startsWith("/")) {
    return target.slice(1);
  }
  const parts = from.split("/").slice(0, -1);
  for (const segment of target.split("/")) {
    if (segment === "..") {
      parts.pop();
    } else if (segment !== "." && segment !== "") {
      parts.push(segment);
    }
  }
  return parts.join("/");
}

function relsOf(part: string) {
  const slash = part.lastIndexOf("/");
  return `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`;
}

/** The workbook part and each worksheet's part, by sheet name. */
function workbookParts(archive: Archive) {
  const root = text(archive.parts.get("_rels/.rels"));
  const main = root
    ? children(rootOf(parseXml(root)), "Relationship").find((link) =>
        link.getAttribute("Type")?.endsWith("/officeDocument"),
      )
    : undefined;
  const workbook = resolveTarget(
    "",
    main?.getAttribute("Target") ?? "xl/workbook.xml",
  );
  const rels = text(archive.parts.get(relsOf(workbook)));
  const source = text(archive.parts.get(workbook));
  if (!rels || !source) {
    throw new NeedsRebuild();
  }
  const targets = new Map(
    children(rootOf(parseXml(rels)), "Relationship").map((link) => [
      link.getAttribute("Id") ?? "",
      {
        path: resolveTarget(workbook, link.getAttribute("Target") ?? ""),
        type: link.getAttribute("Type") ?? "",
      },
    ]),
  );
  const sheets = new Map<string, string>();
  const list = child(rootOf(parseXml(source)), "sheets");
  for (const sheet of list ? children(list, "sheet") : []) {
    const id =
      sheet.getAttributeNS(
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
        "id",
      ) ?? sheet.getAttribute("r:id");
    const target = targets.get(id ?? "");
    if (target?.type.endsWith("/worksheet")) {
      sheets.set(sheet.getAttribute("name") ?? "", target.path);
    }
  }
  const styles = [...targets.values()].find((t) => t.type.endsWith("/styles"));
  const calcChain = [...targets.values()].find((t) =>
    t.type.endsWith("/calcChain"),
  );
  return {
    calcChain: calcChain?.path,
    sheets,
    styles: styles?.path,
    workbook,
  };
}

// ---------------------------------------------------------------- rewriting cells

function parseCellName(name: string) {
  const match = /^([A-Z]+)(\d+)$/.exec(name);
  if (!match) {
    return null;
  }
  let col = 0;
  for (const letter of match[1] ?? "") {
    col = col * 26 + (letter.codePointAt(0) ?? 64) - 64;
  }
  return { col: col - 1, row: Number(match[2]) - 1 };
}

function encodeString(value: string) {
  return value.replaceAll(/_(?=x[0-9a-f]{4}_)/gi, "_x005F_").replaceAll(
    // oxlint-disable-next-line no-control-regex -- the characters XML can't carry, escaped the way Excel writes them
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,
    (char) =>
      `_x${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}_`,
  );
}

/**
 * Writes a cell's value, and with it its formula unless `cacheOnly`, from the
 * edited workbook. Strings go inline, so the shared string table is not
 * touched.
 */
function writeContent(
  sheet: Worksheet,
  element: Element,
  row: number,
  col: number,
  /** `asText` for a table's header, which Excel takes only text in. */
  { asText, cacheOnly }: { asText: boolean; cacheOnly: boolean },
) {
  const formula = formulaAt(sheet, row, col);
  const value = sheet.getCellAt(row, col);
  try {
    const shown = value.is_boolean
      ? value.asBoolean()
        ? "1"
        : "0"
      : value.toString();
    const isText = value.is_text || (asText && !value.is_empty);
    const type = isText
      ? formula
        ? "str"
        : "inlineStr"
      : value.is_boolean
        ? "b"
        : value.is_error
          ? "e"
          : "n";
    if (!cacheOnly) {
      removeNode(child(element, "f"));
      removeNode(child(element, "is"));
      // Metadata for a dynamic array or a value with rich data, which the
      // new content may no longer be.
      element.removeAttribute("cm");
      element.removeAttribute("vm");
    }
    removeNode(child(element, "v"));
    const end = child(element, "extLst") ?? null;
    if (formula && !cacheOnly) {
      insert(element, "f", end).textContent = formula.replace(/^=/, "");
    }
    if (type === "n" || value.is_empty) {
      element.removeAttribute("t");
    } else {
      element.setAttribute("t", type);
    }
    if (type === "inlineStr") {
      const content = insert(insert(element, "is", end), "t");
      content.setAttribute("xml:space", "preserve");
      content.textContent = encodeString(shown);
    } else if (!value.is_empty) {
      insert(element, "v", end).textContent = isText
        ? encodeString(shown)
        : shown;
    }
  } finally {
    value.free();
  }
}

/** A cell's format as the engine reads it, in parts that can be compared. */
function formatOf(sheet: Worksheet, { col, row }: Site, fallback: CellStyle) {
  const style = (sheet.getCellStyleAt(row, col) ?? fallback) as CellStyle;
  const { fill, numberFormat, rest } = readCell(sheet, row, col, fallback);
  return {
    align: style.alignment,
    alignment: JSON.stringify(style.alignment),
    border: JSON.stringify(style.border),
    fill,
    font: JSON.stringify(style.font),
    numberFormat,
    protection: JSON.stringify(style.protection),
    rest,
  };
}
type CellFormat = ReturnType<typeof formatOf>;

/** Each format the original's cells use, by its index in the style table, read from the first cell that has it. */
function originalFormats(
  { defaultStyle: fallback, rebuilt }: SaveBaseline,
  archive: Archive,
  sheets: Map<string, string>,
) {
  const formats = new Map<number, CellFormat>();
  for (const [name, path] of sheets) {
    const at = rebuilt.sheetNames.indexOf(name);
    if (at === -1) {
      continue;
    }
    const sheet = rebuilt.getSheet(at);
    try {
      for (const [, attributes = ""] of (
        text(archive.parts.get(path)) ?? ""
      ).matchAll(/<c\b([^>]*)>/g)) {
        const index = Number(/\ss="(\d+)"/.exec(attributes)?.[1] ?? 0);
        const cell = parseCellName(
          /\sr="([A-Z]+\d+)"/.exec(attributes)?.[1] ?? "",
        );
        if (cell && !formats.has(index)) {
          formats.set(index, formatOf(sheet, cell, fallback));
        }
      }
    } finally {
      sheet.free();
    }
  }
  return formats;
}

/** Cell formats added to the style table as cells need them. */
function styleWriter(
  source: string | undefined,
  readFormats: () => Map<number, CellFormat>,
) {
  const document = source ? parseXml(source) : undefined;
  const added = new Map<string, string>();
  let formats: Map<number, CellFormat> | undefined;
  let changed = false;

  /**
   * Gives a cell the parts of `now` that differ from `was`. A part another cell of the
   * original has is taken from that cell's entry in the style table, so its
   * theme colors and font scheme are the file's own.
   */
  function update(
    cell: Element,
    change: Pick<CellChange, "fill" | "numberFormat" | "rest">,
    was: CellFormat,
    now: CellFormat,
  ) {
    if (!document) {
      throw new NeedsRebuild();
    }
    const root = rootOf(document);
    const xfs = child(root, "cellXfs");
    const fills = child(root, "fills");
    if (!xfs || !fills) {
      throw new NeedsRebuild();
    }
    formats ??= readFormats();
    const known = [...formats];
    const same = known.find(
      ([, format]) =>
        format.rest === now.rest &&
        format.fill === now.fill &&
        format.numberFormat === now.numberFormat,
    );
    // Only for a format copied whole: where one part of it changed, the
    // cell's own entry may have a named style the other one hasn't.
    if (change.rest && same) {
      cell.setAttribute("s", String(same[0]));
      return;
    }
    const base = Number(cell.getAttribute("s") ?? 0);
    const key = JSON.stringify([
      base,
      change.fill && now.fill,
      change.numberFormat && now.numberFormat,
      change.rest && [was.rest, now.rest],
    ]);
    let index = added.get(key);
    if (index === undefined) {
      const entries = children(xfs, "xf");
      const xf = entries[base]?.cloneNode(true);
      if (!(xf instanceof Element)) {
        throw new NeedsRebuild();
      }
      const entryWith = (
        part: "alignment" | "border" | "fill" | "font" | "protection",
      ) => {
        const found = known.find(([, format]) => format[part] === now[part]);
        return found && entries[found[0]];
      };
      if (change.fill) {
        const fillId =
          entryWith("fill")?.getAttribute("fillId") ??
          (now.fill === "none" ? "0" : addSolidFill(fills, now.fill));
        xf.setAttribute("fillId", fillId);
        xf.setAttribute("applyFill", "1");
      }
      if (change.numberFormat) {
        xf.setAttribute("numFmtId", String(formatId(root, now.numberFormat)));
        xf.setAttribute("applyNumberFormat", "1");
      }
      if (change.rest) {
        for (const [part, id, apply] of [
          ["font", "fontId", "applyFont"],
          ["border", "borderId", "applyBorder"],
        ] as const) {
          if (was[part] === now[part]) {
            continue;
          }
          const from = entryWith(part)?.getAttribute(id);
          if (!from) {
            throw new NeedsRebuild();
          }
          xf.setAttribute(id, from);
          xf.setAttribute(apply, "1");
        }
        for (const [part, apply] of [
          ["protection", "applyProtection"],
          ["alignment", "applyAlignment"],
        ] as const) {
          if (was[part] === now[part]) {
            continue;
          }
          const from = entryWith(part);
          if (from) {
            removeNode(child(xf, part));
            const own = child(from, part)?.cloneNode(true);
            if (own) {
              xf.insertBefore(own, part === "alignment" ? xf.firstChild : null);
            }
          } else if (part === "alignment" && isRealigned(was, now)) {
            (
              child(xf, part) ?? insert(xf, part, children(xf)[0] ?? null)
            ).setAttribute("horizontal", String(now.align?.horizontal));
          } else {
            throw new NeedsRebuild();
          }
          xf.setAttribute(apply, "1");
        }
      }
      index = String(entries.length);
      xfs.appendChild(xf);
      xfs.setAttribute("count", String(entries.length + 1));
      added.set(key, index);
      changed = true;
    }
    cell.setAttribute("s", index);
  }

  return {
    bytes: () => (document && changed ? serializeXml(document) : undefined),
    update,
  };
}

/** Whether two formats' alignments differ only from side to side, as merging and centering changes one. */
function isRealigned(was: CellFormat, now: CellFormat) {
  return isEqual(
    { ...was.align, horizontal: undefined },
    { ...now.align, horizontal: undefined },
  );
}

/** Adds a solid fill, as the engine reads one, to the style table, and says its id. */
function addSolidFill(fills: Element, fill: string) {
  const { color, fillType } = JSON.parse(fill) as {
    color?: { hex?: string };
    fillType?: string;
  };
  const hex = color?.hex;
  if (fillType !== "solid" || !hex || !/^[0-9a-f]{6,8}$/i.test(hex)) {
    throw new NeedsRebuild();
  }
  const id = String(children(fills, "fill").length);
  const pattern = insert(insert(fills, "fill"), "patternFill");
  pattern.setAttribute("patternType", "solid");
  insert(pattern, "fgColor").setAttribute(
    "rgb",
    `FF${hex.slice(-6).toUpperCase()}`,
  );
  fills.setAttribute("count", String(Number(id) + 1));
  return id;
}

/** The style table's id for a number format, added when it has none. */
function formatId(root: Element, format: string) {
  if (format === "General") {
    return 0;
  }
  const list =
    child(root, "numFmts") ?? insert(root, "numFmts", children(root)[0]);
  const entries = children(list, "numFmt");
  const existing = entries.find(
    (entry) => entry.getAttribute("formatCode") === format,
  );
  if (existing) {
    return Number(existing.getAttribute("numFmtId"));
  }
  const id =
    entries.reduce(
      (max, entry) => Math.max(max, Number(entry.getAttribute("numFmtId"))),
      163,
    ) + 1;
  const entry = insert(list, "numFmt");
  entry.setAttribute("numFmtId", String(id));
  entry.setAttribute("formatCode", format);
  list.setAttribute("count", String(entries.length + 1));
  return id;
}

/**
 * The original package with only the changed cells rewritten in their
 * worksheets, the cell formats they need added to the style table, a table's
 * columns named as its header cells are, and Excel told to recalculate the workbook when it opens.
 */
async function patchCells(
  baseline: SaveBaseline,
  workbook: Workbook,
  changes: Map<number, SheetChange>,
) {
  const archive = await readArchive(baseline.original);
  const {
    calcChain,
    sheets,
    styles,
    workbook: workbookPath,
  } = workbookParts(archive);
  const styleTable = styleWriter(text(archive.parts.get(styles ?? "")), () =>
    originalFormats(baseline, archive, sheets),
  );
  const written = new Map<string, Uint8Array | undefined>();
  // Whether a formula was written or taken away, and whether a formula's
  // result may differ from the one in the file. The engine can't calculate
  // every formula, so any new content counts where the workbook has one.
  let formulas = false;
  let results = false;
  const hasFormulas = [...sheets.values()].some((path) =>
    /<f[\s>/]/.test(text(archive.parts.get(path)) ?? ""),
  );
  for (const [index, change] of changes) {
    const { cells } = change;
    const sheet = workbook.getSheet(index);
    const was = baseline.rebuilt.getSheet(index);
    try {
      const path = sheets.get(sheet.name);
      const source = text(archive.parts.get(path ?? ""));
      if (!path || !source) {
        throw new NeedsRebuild();
      }
      const patched = patchSheet(source, sheet, change, {
        original: was,
        fallback: baseline.defaultStyle,
        styles: styleTable,
      });
      written.set(path, patched.bytes);
      renameColumns(archive, path, columnRenames(was, sheet), written);
      formulas ||= patched.formulas;
      results ||=
        patched.formulas ||
        cells.some((cell) => cell.cache || (hasFormulas && cell.content));
    } finally {
      was.free();
      sheet.free();
    }
  }
  const styleBytes = styleTable.bytes();
  if (styles && styleBytes) {
    written.set(styles, styleBytes);
  }
  // A formula written or taken away leaves the calculation chain out of step
  // with the cells, and a chain naming a cell with no formula is damage to
  // Excel; dropping the chain is safe, and Excel rebuilds it. The results
  // written here are the engine's, so Excel is asked to calculate them again
  // itself when it opens the workbook.
  if (formulas && calcChain) {
    written.set(calcChain, undefined);
    written.set(
      relsOf(workbookPath),
      withoutRelationship(
        text(archive.parts.get(relsOf(workbookPath))) ?? "",
        "/calcChain",
      ),
    );
    written.set(
      "[Content_Types].xml",
      withoutOverride(
        text(archive.parts.get("[Content_Types].xml")) ?? "",
        `/${calcChain}`,
      ),
    );
  }
  if (results) {
    written.set(
      workbookPath,
      calculateOnLoad(text(archive.parts.get(workbookPath)) ?? ""),
    );
  }
  return writeArchive(archive, written);
}

const escapeRegExp = (value: string) =>
  value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** The source with the empty elements `pattern` matches taken out, or with `fallback` applied when it matches none. */
function withoutElements(
  source: string,
  pattern: RegExp,
  fallback: (source: string) => Uint8Array,
) {
  const stripped = source.replace(pattern, "");
  return stripped === source
    ? fallback(source)
    : new TextEncoder().encode(stripped);
}

function withoutRelationship(source: string, typeEnding: string) {
  return withoutElements(
    source,
    new RegExp(
      `<Relationship\\b[^>]*\\sType="[^"]*${escapeRegExp(typeEnding)}"[^>]*/>`,
      "g",
    ),
    (xml) => {
      const document = parseXml(xml);
      for (const link of children(rootOf(document), "Relationship")) {
        if (link.getAttribute("Type")?.endsWith(typeEnding)) {
          removeNode(link);
        }
      }
      return serializeXml(document);
    },
  );
}

function withoutOverride(source: string, partName: string) {
  return withoutElements(
    source,
    new RegExp(
      `<Override\\b[^>]*\\sPartName="${escapeRegExp(partName)}"[^>]*/>`,
      "g",
    ),
    (xml) => {
      const document = parseXml(xml);
      for (const entry of children(rootOf(document), "Override")) {
        if (entry.getAttribute("PartName") === partName) {
          removeNode(entry);
        }
      }
      return serializeXml(document);
    },
  );
}

/** The workbook part with `fullCalcOnLoad` set on its calculation settings, written into its source in place. */
function calculateOnLoad(source: string) {
  const settings = /<calcPr\b([^>]*?)(\/?)>/.exec(source);
  if (settings) {
    const attributes = settings[1] ?? "";
    const existing = /\sfullCalcOnLoad=(?:"[^"]*"|'[^']*')/;
    const set = existing.test(attributes)
      ? attributes.replace(existing, ' fullCalcOnLoad="1"')
      : `${attributes} fullCalcOnLoad="1"`;
    return new TextEncoder().encode(
      source.slice(0, settings.index) +
        `<calcPr${set}${settings[2] ?? ""}>` +
        source.slice(settings.index + settings[0].length),
    );
  }
  // In the schema's order, calcPr follows the last of these there is.
  let at = -1;
  for (const match of source.matchAll(
    /<\/definedNames>|<definedNames\/>|<\/externalReferences>|<\/functionGroups>|<functionGroups\b[^>]*\/>|<\/sheets>/g,
  )) {
    at = Math.max(at, match.index + match[0].length);
  }
  if (at < 0) {
    throw new NeedsRebuild();
  }
  return new TextEncoder().encode(
    `${source.slice(0, at)}<calcPr fullCalcOnLoad="1"/>${source.slice(at)}`,
  );
}

function patchSheet(
  source: string,
  sheet: Worksheet,
  { cells: changes, merges }: SheetChange,
  {
    original,
    fallback,
    styles,
  }: {
    original: Worksheet;
    fallback: CellStyle;
    styles: ReturnType<typeof styleWriter>;
  },
) {
  const raw = scanSheetData(source);
  const document = parseXml(source);
  const root = rootOf(document);
  const data = child(root, "sheetData");
  if (!data || root.prefix) {
    throw new NeedsRebuild();
  }
  const rows = new Map<number, Element>();
  const cells = new Map<string, Element>();
  let rowNumber = 0;
  for (const row of children(data, "row")) {
    rowNumber = Number(row.getAttribute("r") ?? rowNumber + 1);
    rows.set(rowNumber - 1, row);
    let col = 0;
    for (const cell of children(row, "c")) {
      const name = cell.getAttribute("r") ?? cellName(rowNumber - 1, col);
      col = (parseCellName(name)?.col ?? col) + 1;
      cells.set(name, cell);
    }
  }
  const headers = tableHeaders(sheet);
  const shared = new Set<string>();
  let formulas = false;
  for (const change of changes) {
    const name = cellName(change.row, change.col);
    const existing = cells.get(name);
    const formula = existing && child(existing, "f");
    if (change.content) {
      // An array formula covers cells beyond its own, which the rebuild keeps
      // in step and the rewrite would not.
      if (
        formula?.getAttribute("t") === "array" ||
        sheet.isSpillSource(change.row, change.col) ||
        sheet.isSpillTarget(change.row, change.col)
      ) {
        throw new NeedsRebuild();
      }
      if (formula?.getAttribute("t") === "shared") {
        shared.add(formula.getAttribute("si") ?? "");
      }
      if (formula || sheet.getFormulaAt(change.row, change.col)) {
        formulas = true;
      }
    }
  }

  const dimension = child(root, "dimension");
  let bounds = parseRange(dimension?.getAttribute("ref") ?? "");
  const touched = new Set<Element>();
  for (const change of changes) {
    const { col, row } = change;
    const name = cellName(row, col);
    let element = cells.get(name);
    if (!element) {
      let parent = rows.get(row);
      if (!parent) {
        const before = children(data, "row").find(
          (item) => Number(item.getAttribute("r")) > row + 1,
        );
        parent = insert(data, "row", before ?? null);
        parent.setAttribute("r", String(row + 1));
        rows.set(row, parent);
      }
      parent.removeAttribute("spans");
      const before = children(parent, "c").find(
        (item) =>
          (parseCellName(item.getAttribute("r") ?? "")?.col ?? -1) > col,
      );
      element = insert(parent, "c", before ?? child(parent, "extLst") ?? null);
      element.setAttribute("r", name);
      const format = inheritedFormat(root, parent, col);
      if (format) {
        element.setAttribute("s", format);
      }
      cells.set(name, element);
      bounds = bounds && {
        c0: Math.min(bounds.c0, col),
        c1: Math.max(bounds.c1, col),
        r0: Math.min(bounds.r0, row),
        r1: Math.max(bounds.r1, row),
      };
    }
    touched.add(element);
    if (change.content || change.cache) {
      writeContent(sheet, element, row, col, {
        asText: headers.has(name),
        cacheOnly: !change.content,
      });
    }
    if (change.fill || change.numberFormat || change.rest) {
      styles.update(
        element,
        change,
        formatOf(original, change, fallback),
        formatOf(sheet, change, fallback),
      );
    }
  }

  // A shared formula is written once, at its first cell, and the cells after
  // it borrow it; when one of its cells changes, the rest get their own.
  if (shared.size > 0) {
    for (const [name, element] of cells) {
      const formula = child(element, "f");
      const at = parseCellName(name);
      if (
        !formula ||
        !at ||
        formula.getAttribute("t") !== "shared" ||
        !shared.has(formula.getAttribute("si") ?? "") ||
        changes.some((c) => c.content && c.row === at.row && c.col === at.col)
      ) {
        continue;
      }
      const expanded = formulaAt(sheet, at.row, at.col);
      if (!expanded) {
        throw new NeedsRebuild();
      }
      formula.removeAttribute("t");
      formula.removeAttribute("si");
      formula.removeAttribute("ref");
      formula.textContent = expanded.replace(/^=/, "");
      touched.add(element);
    }
  }

  const edits: Splice[] = [];
  if (bounds && dimension) {
    const start = cellName(bounds.r0, bounds.c0);
    const end = cellName(bounds.r1, bounds.c1);
    const ref = start === end ? start : `${start}:${end}`;
    if (ref !== dimension.getAttribute("ref")) {
      const tag = /<dimension\b[^>]*?\sref="([^"]*)"/.exec(source);
      if (!tag?.[1]) {
        throw new NeedsRebuild();
      }
      const at = tag.index + tag[0].length - 1 - tag[1].length;
      edits.push({ end: at + tag[1].length, start: at, text: ref });
    }
  }
  edits.push(...sheetDataSplices(source, raw, root, touched));
  if (merges) {
    edits.push(mergesSplice(source, raw, merges));
  }
  return { bytes: new TextEncoder().encode(splice(source, edits)), formulas };
}

/** The format a cell with none of its own has: its row's, or else its column's. */
function inheritedFormat(root: Element, row: Element, col: number) {
  if (/^(?:1|true)$/.test(row.getAttribute("customFormat") ?? "")) {
    return row.getAttribute("s");
  }
  const columns = child(root, "cols");
  return (columns ? children(columns, "col") : [])
    .find(
      (each) =>
        Number(each.getAttribute("min")) <= col + 1 &&
        Number(each.getAttribute("max")) >= col + 1,
    )
    ?.getAttribute("style");
}

/** Writes a sheet's merged cells in place of the ones it has, or where the schema has them. */
function mergesSplice(
  source: string,
  { close, element }: ReturnType<typeof scanSheetData>,
  merges: string[],
): Splice {
  const written =
    merges.length === 0
      ? ""
      : `<mergeCells count="${merges.length}">${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join("")}</mergeCells>`;
  // What the schema puts between a sheet's cells and its merged cells.
  const between =
    /\s*<(sheetCalcPr|sheetProtection|protectedRanges|scenarios|autoFilter|sortState|dataConsolidate|customSheetViews)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/y;
  let start = close === undefined ? element.end : close + "</sheetData>".length;
  between.lastIndex = start;
  while (between.test(source)) {
    start = between.lastIndex;
  }
  const existing = /\s*<mergeCells\b[^>]*?(?:\/>|>[\s\S]*?<\/mergeCells>)/y;
  existing.lastIndex = start;
  return {
    end: existing.test(source) ? existing.lastIndex : start,
    start,
    text: written,
  };
}

// ---------------------------------------------------------------- table columns

/** A column of the table at `reference` to be named for its header cell. */
type ColumnRename = {
  from: string;
  /** Its place among the table's columns, from 0. */
  index: number;
  reference: string;
  to: string;
};

type TableRead = {
  columns?: { name: string }[];
  headerRowCount?: number;
  reference?: string;
};

function tablesOf(sheet: Worksheet): TableRead[] {
  try {
    // The engine types its tables as any; these are the fields it gives each.
    const tables = sheet.tables as TableRead[] | null | undefined;
    return tables ?? [];
  } catch {
    return [];
  }
}

/** The table columns whose header cell differs between the sheets. A header Excel wouldn't take for one is refused. */
function columnRenames(before: Worksheet, after: Worksheet): ColumnRename[] {
  return tablesOf(after).flatMap(
    ({ columns = [], headerRowCount, reference = "" }) => {
      const range = parseRange(reference);
      if (!range || headerRowCount === 0) {
        return [];
      }
      const header = (sheet: Worksheet, index: number) =>
        sheet.getCellAt(range.r0, range.c0 + index);
      const renames = columns.flatMap(({ name }, index) => {
        const was = header(before, index);
        const now = header(after, index);
        try {
          return was.toString() === now.toString()
            ? []
            : [{ from: name, index, reference, to: now.toString() }];
        } finally {
          was.free();
          now.free();
        }
      });
      const names = columns.map(
        ({ name }, index) =>
          renames.find((rename) => rename.index === index)?.to ?? name,
      );
      if (
        renames.length > 0 &&
        (names.includes("") ||
          new Set(names.map((name) => name.toLowerCase())).size <
            names.length ||
          renames.some(({ index }) =>
            after.getFormulaAt(range.r0, range.c0 + index),
          ))
      ) {
        throw new Unsavable(["table column names"]);
      }
      return renames;
    },
  );
}

/** Writes the renames into the parts of the tables on the sheet at `path`. */
function renameColumns(
  archive: Archive,
  path: string,
  renames: ColumnRename[],
  written: Map<string, Uint8Array | undefined>,
) {
  if (renames.length === 0) {
    return;
  }
  if (renames.some(({ from }) => isColumnInFormula(archive, from))) {
    throw new Unsavable(["column names that formulas use"]);
  }
  const rels = text(archive.parts.get(relsOf(path)));
  const parts = (rels ? children(rootOf(parseXml(rels)), "Relationship") : [])
    .filter((link) => link.getAttribute("Type")?.endsWith("/table"))
    .map((link) => resolveTarget(path, link.getAttribute("Target") ?? ""));
  for (const [reference, columns] of Object.entries(
    group(renames, (rename) => rename.reference),
  )) {
    const part = parts.find((each) =>
      (text(archive.parts.get(each)) ?? "").includes(` ref="${reference}"`),
    );
    const source = text(archive.parts.get(part ?? ""));
    if (!part || !source) {
      throw new Unsavable(["table column names"]);
    }
    let index = -1;
    written.set(
      part,
      new TextEncoder().encode(
        source.replaceAll(/<tableColumn\b[^>]*>/g, (tag) => {
          index += 1;
          const rename = columns?.find((each) => each.index === index);
          return rename
            ? tag.replace(
                /(\sname=)(?:"[^"]*"|'[^']*')/,
                (_, start: string) => `${start}"${columnName(rename.to)}"`,
              )
            : tag;
        }),
      ),
    );
  }
}

/** A column's name as an attribute, its line breaks as Excel writes them. */
function columnName(name: string) {
  return encodeXml(
    encodeString(name).replaceAll(
      /[\t\n\r]/g,
      (char) =>
        `_x${(char.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}_`,
    ),
  ).replaceAll('"', "&quot;");
}

/** Whether a formula or a name anywhere in the workbook names a table column, as `Budget[Q1]` does. */
function isColumnInFormula(archive: Archive, column: string) {
  // The characters a formula writes an apostrophe before in a column's name.
  const name = encodeXml(column.replaceAll(/[[\]#'@]/g, "'$&")).toLowerCase();
  const formulas =
    /<(?:\w+:)?(?:f|formula\d?|definedName|calculatedColumnFormula|totalsRowFormula)\b[^>]*>([^<]*)</g;
  return [...archive.parts].some(
    ([part, bytes]) =>
      part.endsWith(".xml") &&
      [...(text(bytes) ?? "").matchAll(formulas)].some(([, formula = ""]) => {
        const written = formula.toLowerCase();
        return written.includes(`[${name}]`) || written.includes(`[@${name}]`);
      }),
  );
}

// ---------------------------------------------------------------- writing in place

/** Text to put in place of `start`..`end` of a part's source; an insertion when the two are equal. */
type Splice = { end: number; start: number; text: string };

function splice(source: string, edits: Splice[]) {
  let result = source;
  // Last first, so each edit's offsets still hold. Where a replacement and
  // insertions start at one place (a new row before a row whose start tag
  // changes), the replacement goes first and the insertions land ahead of
  // it, in the order they were given in.
  const ordered = edits
    .map((edit, order) => ({ ...edit, order }))
    .sort((a, b) => b.start - a.start || b.end - a.end || b.order - a.order);
  for (const edit of ordered) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return result;
}

type Span = { end: number; start: number };
type RawRow = Span & {
  cells: { col: number; name: string; span: Span }[];
  /** Where its closing tag starts, or none for a row written as `<row/>`. */
  close: number | undefined;
  /** Where the row's own `extLst`, after its cells, starts, or none. */
  extension: number | undefined;
  number: number;
  /** Where its start tag ends. */
  openEnd: number;
};

/** Where each row and cell of a worksheet's `sheetData` sits in its source. */
function scanSheetData(source: string) {
  const open = /<sheetData\b[^>]*?(\/?)>/.exec(source);
  if (!open) {
    throw new NeedsRebuild();
  }
  const element = { end: open.index + open[0].length, start: open.index };
  if (open[1]) {
    return { close: undefined, element, rows: [] };
  }
  const close = source.indexOf("</sheetData>", element.end);
  if (close < 0) {
    throw new NeedsRebuild();
  }
  const rows: RawRow[] = [];
  const rowTag = /<row\b([^>]*?)(\/?)>/g;
  rowTag.lastIndex = element.end;
  for (
    let match = rowTag.exec(source);
    match && match.index < close;
    match = rowTag.exec(source)
  ) {
    const number = Number(/\sr="(\d+)"/.exec(match[1] ?? "")?.[1]);
    if (!number) {
      throw new NeedsRebuild();
    }
    const openEnd = match.index + match[0].length;
    if (match[2]) {
      rows.push({
        cells: [],
        close: undefined,
        end: openEnd,
        extension: undefined,
        number,
        openEnd,
        start: match.index,
      });
      continue;
    }
    const rowClose = source.indexOf("</row>", openEnd);
    if (rowClose < 0 || rowClose > close) {
      throw new NeedsRebuild();
    }
    const cells: RawRow["cells"] = [];
    const cellTag = /<c\b([^>]*?)(?:\/>|>[\s\S]*?<\/c>)/g;
    cellTag.lastIndex = openEnd;
    for (
      let cell = cellTag.exec(source);
      cell && cell.index < rowClose;
      cell = cellTag.exec(source)
    ) {
      const name = /\sr="([A-Z]+\d+)"/.exec(cell[1] ?? "")?.[1];
      const at = name && parseCellName(name);
      if (!name || !at) {
        throw new NeedsRebuild();
      }
      cells.push({
        col: at.col,
        name,
        span: { end: cell.index + cell[0].length, start: cell.index },
      });
    }
    const afterCells = cells.at(-1)?.span.end ?? openEnd;
    const extension = source.slice(afterCells, rowClose).indexOf("<extLst");
    rows.push({
      cells,
      close: rowClose,
      end: rowClose + "</row>".length,
      extension: extension >= 0 ? afterCells + extension : undefined,
      number,
      openEnd,
      start: match.index,
    });
    rowTag.lastIndex = rowClose;
  }
  return { close, element, rows };
}

/**
 * The splices that write the touched cells into the worksheet's source: each
 * existing cell in place, a new cell among its row's cells, a new row among
 * the rows. Nothing else in the source moves.
 */
function sheetDataSplices(
  source: string,
  raw: ReturnType<typeof scanSheetData>,
  root: Element,
  touched: Set<Element>,
) {
  const edits: Splice[] = [];
  const write = (element: Element) => serializeInPlace(element, root);
  const rawRows = new Map(raw.rows.map((row) => [row.number, row]));
  const rawCells = new Map(
    raw.rows.flatMap((row) => row.cells.map((cell) => [cell.name, cell.span])),
  );
  const added = new Map<number, Element[]>();
  const newRows = new Map<number, Element>();
  for (const element of touched) {
    const name = element.getAttribute("r") ?? "";
    const span = rawCells.get(name);
    if (span) {
      edits.push({ ...span, text: write(element) });
      continue;
    }
    const row = element.parentNode;
    const number = parseCellName(name)?.row;
    if (!(row instanceof Element) || number === undefined) {
      throw new NeedsRebuild();
    }
    const existing = rawRows.get(number + 1);
    if (!existing || existing.close === undefined) {
      newRows.set(number + 1, row);
    } else {
      added.set(number + 1, [...(added.get(number + 1) ?? []), element]);
    }
  }
  for (const [number, elements] of added) {
    const row = rawRows.get(number);
    if (!row || row.close === undefined) {
      continue;
    }
    // `spans` is the row's first and last column, a hint Excel reads ahead
    // of the cells; a cell outside it takes the hint away.
    const tag = source.slice(row.start, row.openEnd);
    const spans = /\sspans="([^"]*)"/.exec(tag);
    const [first = 0, last = 0] = (/^(\d+):(\d+)$/.exec(spans?.[1] ?? "") ?? [])
      .slice(1)
      .map(Number);
    const outside = elements.some((element) => {
      const col =
        (parseCellName(element.getAttribute("r") ?? "")?.col ?? 0) + 1;
      return col < first || col > last;
    });
    if (spans && outside) {
      edits.push({
        end: row.openEnd,
        start: row.start,
        text: tag.replace(spans[0], ""),
      });
    }
    for (const element of elements.sort(
      (a, b) =>
        (parseCellName(a.getAttribute("r") ?? "")?.col ?? 0) -
        (parseCellName(b.getAttribute("r") ?? "")?.col ?? 0),
    )) {
      const col = parseCellName(element.getAttribute("r") ?? "")?.col ?? 0;
      const at =
        row.cells.find((cell) => cell.col > col)?.span.start ??
        row.extension ??
        row.close;
      edits.push({ end: at, start: at, text: write(element) });
    }
  }
  const rowsInOrder = [...newRows].sort(([a], [b]) => a - b);
  if (raw.close === undefined) {
    if (rowsInOrder.length > 0) {
      edits.push({
        ...raw.element,
        text: `<sheetData>${rowsInOrder.map(([, row]) => write(row)).join("")}</sheetData>`,
      });
    }
    return edits;
  }
  for (const [number, row] of rowsInOrder) {
    const existing = rawRows.get(number);
    if (existing) {
      // A row written as `<row/>`, which now has cells.
      edits.push({
        end: existing.end,
        start: existing.start,
        text: write(row),
      });
      continue;
    }
    const at =
      raw.rows.find((item) => item.number > number)?.start ?? raw.close;
    edits.push({ end: at, start: at, text: write(row) });
  }
  return edits;
}

/** An element as XML for its place in the part, without the namespaces the part's root already declares. */
function serializeInPlace(element: Element, root: Element) {
  let xml = new XMLSerializer().serializeToString(element);
  for (const attribute of Array.from(root.attributes)) {
    if (attribute.name === "xmlns" || attribute.name.startsWith("xmlns:")) {
      xml = xml.replaceAll(` ${attribute.name}="${attribute.value}"`, "");
    }
  }
  return xml;
}

function parseRange(ref: string) {
  const [first, last = first] = ref.split(":");
  const start = parseCellName(first ?? "");
  const end = parseCellName(last ?? "");
  return start && end
    ? { c0: start.col, c1: end.col, r0: start.row, r1: end.row }
    : null;
}

/** The cells that are a table's header row, by name. */
function tableHeaders(sheet: Worksheet) {
  const names = new Set<string>();
  for (const { headerRowCount, reference } of tablesOf(sheet)) {
    const range = parseRange(reference ?? "");
    if (!range || headerRowCount === 0) {
      continue;
    }
    for (let col = range.c0; col <= range.c1; col++) {
      names.add(cellName(range.r0, col));
    }
  }
  return names;
}

// ---------------------------------------------------------------- what a rebuild loses

/**
 * What the engine's rebuild leaves out that the original has, in words a
 * person knows: parts of the package it drops, and features it drops from the
 * worksheets. The document properties (title, author) are not counted.
 */
async function rebuildLosses(original: Uint8Array, rebuilt: Uint8Array) {
  const [before, after] = await Promise.all([
    readArchive(original),
    readArchive(rebuilt),
  ]);
  const loses = new Set<string>();
  const partCounts = (archive: Archive) => {
    const counts = new Map<string, number>();
    for (const name of archive.parts.keys()) {
      const kind = partKind(name);
      if (kind) {
        counts.set(kind, (counts.get(kind) ?? 0) + 1);
      }
    }
    return counts;
  };
  const kept = partCounts(after);
  for (const [kind, count] of partCounts(before)) {
    if ((kept.get(kind) ?? 0) < count) {
      loses.add(kind);
    }
  }
  // Inside the parts the rebuild keeps, sheet by sheet, and in the
  // document's properties.
  const featuresAfter = new Map(
    [...sheetPaths(after)].map(([sheet, path]) => [
      sheet,
      sheetFeatures(text(after.parts.get(path)) ?? ""),
    ]),
  );
  for (const [sheet, path] of sheetPaths(before)) {
    const keptFeatures = featuresAfter.get(sheet) ?? new Map<string, number>();
    for (const [feature, count] of sheetFeatures(
      text(before.parts.get(path)) ?? "",
    )) {
      if ((keptFeatures.get(feature) ?? 0) < count) {
        loses.add(feature);
      }
    }
  }
  if (defaultFont(before) !== defaultFont(after)) {
    loses.add("default font");
  }
  for (const lost of documentPropertyLosses(before, after)) {
    loses.add(lost);
  }
  return [...loses].sort();
}

/** The name a person knows a package part by, or undefined for one whose loss isn't counted. */
function partKind(name: string) {
  const path = name.toLowerCase();
  if (
    path.endsWith(".rels") ||
    path === "[content_types].xml" ||
    path.startsWith("docprops/") ||
    path.endsWith("calcchain.xml") ||
    path.endsWith("sharedstrings.xml") ||
    path.endsWith("styles.xml") ||
    path.endsWith("workbook.xml") ||
    /\/theme\/theme\d*\.xml$/.test(path) ||
    /\/worksheets\/[^/]+\.xml$/.test(path) ||
    /\/chartsheets\/[^/]+\.xml$/.test(path)
  ) {
    return undefined;
  }
  const kinds: [RegExp, string][] = [
    [/pivot(cache|table)/, "pivot tables"],
    [/vbaproject/, "macros"],
    [/externallink/, "links to other workbooks"],
    [/^customxml\//, "custom data"],
    [/slicer/, "slicers"],
    [/timeline/, "timelines"],
    [/printersettings/, "print settings"],
    [/connections\.xml$|querytable/, "data connections"],
    [/threadedcomment|persons?\//, "threaded comments"],
    [/comments\d*\.xml$|vmldrawing/, "comments"],
    [/\/charts\/|\/drawings\/|\/media\//, "charts and pictures"],
    [/\/tables\//, "tables"],
    [/metadata\.xml$/, "dynamic arrays"],
    [/richdata/, "pictures in cells"],
  ];
  return kinds.find(([pattern]) => pattern.test(path))?.[1] ?? "other parts";
}

function sheetPaths(archive: Archive) {
  try {
    return workbookParts(archive).sheets;
  } catch {
    return new Map<string, string>();
  }
}

/** The name and size of the font a cell with no format has. */
function defaultFont(archive: Archive) {
  let styles: string | undefined;
  try {
    styles = text(archive.parts.get(workbookParts(archive).styles ?? ""));
  } catch {
    return undefined;
  }
  if (!styles) {
    return undefined;
  }
  const root = rootOf(parseXml(styles));
  const [formats, fonts] = ["cellXfs", "fonts"].map((name) => {
    const list = child(root, name);
    return list ? children(list) : [];
  });
  const font = fonts?.[Number(formats?.[0]?.getAttribute("fontId") ?? 0)];
  return ["name", "sz"]
    .map((name) => font && child(font, name)?.getAttribute("val"))
    .join(" ");
}

/** How many of each feature a worksheet's XML has, by the name a person knows it by. */
function sheetFeatures(xml: string) {
  const counts = new Map<string, number>();
  const add = (feature: string, pattern: RegExp) => {
    const count = xml.match(pattern)?.length ?? 0;
    if (count > 0) {
      counts.set(feature, (counts.get(feature) ?? 0) + count);
    }
  };
  add("conditional formatting", /<(?:x14:)?cfRule\b/g);
  add("data validation", /<(?:x14:)?dataValidation\b/g);
  add(
    "headers and footers",
    /<headerFooter\b|<(?:odd|even|first)(?:Header|Footer)\b/g,
  );
  add("page margins", /<pageMargins\b/g);
  add("page setup", /<pageSetup\b/g);
  add("print options", /<printOptions\b/g);
  add("page breaks", /<(?:rowBreaks|colBreaks|brk)\b/g);
  add("sheet views", /<sheetView\b/g);
  add("tab colors", /<tabColor\b/g);
  add("sheet protection", /<sheetProtection\b/g);
  add("newer Excel features", /<extLst\b|<ext\b/g);
  add("sparklines", /<x14:sparkline\b/g);
  add("links", /<hyperlink\b/g);
  add("protected ranges", /<protectedRange\b/g);
  // Settings the elements above have as attributes, those that are off or as
  // Excel has them anyway left out.
  add(
    "sheet views",
    /<sheetView\b[^>]*?\sshow(?:GridLines|Zeros|RowColHeaders)="(?:0|false)"/g,
  );
  for (const attribute of [
    `showFormulas="(?:1|true)"`,
    `rightToLeft="(?:1|true)"`,
    `view="page`,
  ]) {
    add("sheet views", new RegExp(`<sheetView\\b[^>]*?\\s${attribute}`, "g"));
  }
  add("page setup", /<pageSetUpPr\b[^>]*?\sfitToPage="(?:1|true)"/g);
  for (const attribute of [
    "orientation",
    "paperSize",
    "scale",
    "fitToWidth",
    "fitToHeight",
  ]) {
    add("page setup", new RegExp(`<pageSetup\\b[^>]*?\\s${attribute}=`, "g"));
  }
  add("grouped rows and columns", /<(?:row|col)\b[^>]*?\soutlineLevel="[1-9]/g);
  add("row formats", /<row\b[^>]*?\scustomFormat="(?:1|true)"/g);
  let columns = 0;
  for (const [column] of xml.matchAll(/<col\b[^>]*?\sstyle="[1-9][^>]*>/g)) {
    const [first, last] = ["min", "max"].map((edge) =>
      Number(new RegExp(`\\s${edge}="(\\d+)"`).exec(column)?.[1] ?? 0),
    );
    columns += (last ?? 0) - (first ?? 0) + 1;
  }
  if (columns > 0) {
    counts.set("column formats", columns);
  }
  return counts;
}

/** What of the document's own properties (title, author, company, custom fields) the rebuild leaves out. */
function documentPropertyLosses(before: Archive, after: Archive) {
  const loses: string[] = [];
  const fields = (part: string, names: string[]) => {
    const xml = text(before.parts.get(part)) ?? "";
    const kept = text(after.parts.get(part)) ?? "";
    return names.some((name) => {
      const value = new RegExp(`<${name}\\b[^>]*>([^<]+)</${name}>`).exec(
        xml,
      )?.[1];
      return value !== undefined && !kept.includes(`>${value}</${name}>`);
    });
  };
  if (
    fields("docProps/core.xml", [
      "dc:title",
      "dc:subject",
      "dc:creator",
      "dc:description",
      "cp:keywords",
      "cp:category",
    ])
  ) {
    loses.push("title and author");
  }
  if (fields("docProps/app.xml", ["Company", "Manager"])) {
    loses.push("company and manager");
  }
  const custom = (archive: Archive) =>
    (text(archive.parts.get("docProps/custom.xml")) ?? "").match(/<property\b/g)
      ?.length ?? 0;
  if (custom(after) < custom(before)) {
    loses.push("custom properties");
  }
  return loses;
}
