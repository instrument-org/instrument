/**
 * Saving a workbook the person edited in its tab without losing what the
 * engine does not model.
 *
 * The engine (Duke sheets, behind react-xlsx) saves by rebuilding the whole
 * package from its own model, which drops pivot tables, macros, links to other
 * workbooks, printer settings and more. So a save starts from the file's own
 * bytes and rewrites only the cells that changed in its worksheet XML, leaving
 * every other part as it was. Only when an edit is more than a cell's value,
 * formula, fill or number format (a merge, a row inserted, a font) does the
 * engine's rebuild go to disk, and then only if it loses nothing the original
 * had.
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

import { withRelativeTargets } from "./xlsx-package";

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
  | { kind: "refused"; loses: string[] };

/** A cell that differs, by what about it differs. */
type CellChange = {
  /** The cached result of a formula that did not change. */
  cache?: boolean;
  col: number;
  content?: boolean;
  fill?: boolean;
  numberFormat?: boolean;
  row: number;
};

/** Why the rebuild has to be used: an edit the cell rewrite can't carry. */
class NeedsRebuild extends Error {}

/** The original workbook read back through the engine's rebuild, for comparing edits against. */
export type SaveBaseline = {
  /** How a cell with no format of its own reads after a rebuild gives it one. */
  defaultStyle: CellStyle;
  original: Uint8Array;
  rebuilt: Workbook;
};

/**
 * Reads the original once, for every save of the session: its rebuild through
 * the engine, calculated as the viewer calculates it.
 */
export async function readBaseline(
  engine: SheetsEngine,
  original: Uint8Array,
): Promise<SaveBaseline> {
  const read = engine.Workbook.fromBytes(await withRelativeTargets(original));
  try {
    const bytes = read.saveXlsxBytes();
    const rebuilt = engine.Workbook.fromBytes(bytes);
    rebuilt.calculate();
    return { defaultStyle: defaultStyle(engine, bytes), original, rebuilt };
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
  const workbook = engine.Workbook.fromBytes(edited);
  try {
    workbook.calculate();
    let changes: Map<number, CellChange[]>;
    try {
      changes = workbookChanges(baseline, workbook);
    } catch (error) {
      if (!(error instanceof NeedsRebuild)) {
        throw error;
      }
      return await wholeSave(baseline.original, edited);
    }
    if (changes.size === 0) {
      return { bytes: baseline.original, kind: "original" };
    }
    try {
      return {
        bytes: await patchCells(baseline.original, workbook, changes),
        kind: "cells",
      };
    } catch (error) {
      if (!(error instanceof NeedsRebuild)) {
        throw error;
      }
      return await wholeSave(baseline.original, edited);
    }
  } finally {
    workbook.free();
  }
}

async function wholeSave(
  original: Uint8Array,
  edited: Uint8Array,
): Promise<WorkbookSave> {
  const loses = await rebuildLosses(original, edited);
  return loses.length > 0
    ? { kind: "refused", loses }
    : { bytes: edited, kind: "whole" };
}

// ---------------------------------------------------------------- comparing

/**
 * The cells that differ between two rebuilds, by sheet index, each by what
 * differs. Throws `NeedsRebuild` for any difference a cell rewrite can't carry.
 */
function workbookChanges(baseline: SaveBaseline, after: Workbook) {
  const before = baseline.rebuilt;
  if (
    JSON.stringify(before.sheetNames) !== JSON.stringify(after.sheetNames) ||
    before.chartsheetCount !== after.chartsheetCount ||
    JSON.stringify(before.namedRanges) !== JSON.stringify(after.namedRanges)
  ) {
    throw new NeedsRebuild();
  }
  const changes = new Map<number, CellChange[]>();
  for (let index = 0; index < before.sheetCount; index++) {
    const a = before.getSheet(index);
    const b = after.getSheet(index);
    try {
      if (sheetShape(a) !== sheetShape(b)) {
        throw new NeedsRebuild();
      }
      const found = sheetChanges(a, b, baseline.defaultStyle);
      if (found.length > 0) {
        changes.set(index, found);
      }
    } finally {
      a.free();
      b.free();
    }
  }
  return changes;
}

/**
 * Everything about a sheet besides its cells that an edit can change: a
 * difference here is an edit the cell rewrite can't carry. Column widths and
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
    read(() => sheet.mergedRegions),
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
  fill?: unknown;
  numberFormat?: { formatString?: string };
};

type CellRead = {
  fill: string;
  formula: string;
  numberFormat: string;
  rest: string;
  value: string;
};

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
    formula: sheet.getFormulaAt(row, col) ?? "",
    numberFormat: numberFormat?.formatString ?? "General",
    rest: JSON.stringify(rest),
    value: text,
  };
}

/** Each cell in either sheet's used range that differs, by what differs. */
function sheetChanges(
  before: Worksheet,
  after: Worksheet,
  fallback: CellStyle,
) {
  const extent = (sheet: Worksheet) =>
    sheet.usedRange() as [number, number, number, number] | null | undefined;
  const a = extent(before);
  const b = extent(after);
  if (!a && !b) {
    return [];
  }
  const [r0, c0, r1, c1] = [
    Math.min(a?.[0] ?? Infinity, b?.[0] ?? Infinity),
    Math.min(a?.[1] ?? Infinity, b?.[1] ?? Infinity),
    Math.max(a?.[2] ?? -1, b?.[2] ?? -1),
    Math.max(a?.[3] ?? -1, b?.[3] ?? -1),
  ];
  const changes: CellChange[] = [];
  for (let row = r0; row <= r1; row++) {
    for (let col = c0; col <= c1; col++) {
      const was = readCell(before, row, col, fallback);
      const now = readCell(after, row, col, fallback);
      if (now.rest !== was.rest) {
        throw new NeedsRebuild();
      }
      const change: CellChange = { col, row };
      if (now.formula !== was.formula) {
        change.content = true;
      } else if (now.value !== was.value) {
        if (now.formula) {
          change.cache = true;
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
      if (
        change.cache ||
        change.content ||
        change.fill ||
        change.numberFormat
      ) {
        changes.push(change);
      }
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

function columnName(col: number) {
  let letters = "";
  for (let n = col + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCodePoint(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

const cellName = (row: number, col: number) => `${columnName(col)}${row + 1}`;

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
  cacheOnly: boolean,
) {
  const formula = sheet.getFormulaAt(row, col);
  const value = sheet.getCellAt(row, col);
  try {
    const shown = value.is_boolean
      ? value.asBoolean()
        ? "1"
        : "0"
      : value.toString();
    const type = value.is_boolean
      ? "b"
      : value.is_error
        ? "e"
        : value.is_text
          ? formula
            ? "str"
            : "inlineStr"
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
      insert(element, "v", end).textContent = value.is_text
        ? encodeString(shown)
        : shown;
    }
  } finally {
    value.free();
  }
}

/** Cell formats added to the style table as cells need them. */
function styleWriter(source: string | undefined) {
  const document = source ? parseXml(source) : undefined;
  const added = new Map<string, string>();
  let changed = false;

  function update(
    cell: Element,
    fill: string | undefined,
    format: string | undefined,
  ) {
    if (fill === undefined && format === undefined) {
      return;
    }
    if (!document) {
      throw new NeedsRebuild();
    }
    const root = rootOf(document);
    const xfs = child(root, "cellXfs");
    const fills = child(root, "fills");
    if (!xfs || !fills) {
      throw new NeedsRebuild();
    }
    const base = Number(cell.getAttribute("s") ?? 0);
    const key = JSON.stringify([base, fill, format]);
    let index = added.get(key);
    if (index === undefined) {
      const original = children(xfs, "xf")[base];
      if (!original) {
        throw new NeedsRebuild();
      }
      const xf = original.cloneNode(true);
      if (!(xf instanceof Element)) {
        throw new NeedsRebuild();
      }
      if (fill !== undefined) {
        let fillId = 0;
        if (fill !== "none") {
          fillId = children(fills, "fill").length;
          const pattern = insert(insert(fills, "fill"), "patternFill");
          pattern.setAttribute("patternType", "solid");
          insert(pattern, "fgColor").setAttribute("rgb", `FF${fill}`);
          fills.setAttribute("count", String(fillId + 1));
        }
        xf.setAttribute("fillId", String(fillId));
        xf.setAttribute("applyFill", "1");
      }
      if (format !== undefined) {
        xf.setAttribute("numFmtId", String(formatId(root, format)));
        xf.setAttribute("applyNumberFormat", "1");
      }
      index = String(children(xfs, "xf").length);
      xfs.appendChild(xf);
      xfs.setAttribute("count", String(Number(index) + 1));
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

/** The fill a cell has in the edited workbook, as the style table writes it: a six-digit color, or none. */
function solidFill(sheet: Worksheet, row: number, col: number) {
  const style = sheet.getCellStyleAt(row, col) as
    | { fill?: { color?: { hex?: string }; fillType?: string } }
    | undefined;
  const fill = style?.fill;
  if (!fill || fill.fillType === "none") {
    return "none";
  }
  const hex = fill.color?.hex;
  if (fill.fillType !== "solid" || !hex || !/^[0-9a-f]{6,8}$/i.test(hex)) {
    throw new NeedsRebuild();
  }
  return hex.slice(-6).toUpperCase();
}

/**
 * The original package with only the changed cells rewritten in their
 * worksheets, the cell formats they need added to the style table, and Excel
 * told to recalculate the workbook when it opens.
 */
async function patchCells(
  original: Uint8Array,
  workbook: Workbook,
  changes: Map<number, CellChange[]>,
) {
  const archive = await readArchive(original);
  const {
    calcChain,
    sheets,
    styles,
    workbook: workbookPath,
  } = workbookParts(archive);
  const styleTable = styleWriter(text(archive.parts.get(styles ?? "")));
  const written = new Map<string, Uint8Array | undefined>();
  // Whether a formula was written or taken away, and whether any formula's
  // cached result was rewritten.
  let formulas = false;
  let results = false;
  for (const [index, cells] of changes) {
    const sheet = workbook.getSheet(index);
    try {
      const path = sheets.get(sheet.name);
      const source = text(archive.parts.get(path ?? ""));
      if (!path || !source) {
        throw new NeedsRebuild();
      }
      const patched = patchSheet(source, sheet, cells, styleTable);
      written.set(path, patched.bytes);
      formulas ||= patched.formulas;
      results ||= patched.formulas || cells.some((cell) => cell.cache);
    } finally {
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

function withoutRelationship(source: string, typeEnding: string) {
  const document = parseXml(source);
  for (const link of children(rootOf(document), "Relationship")) {
    if (link.getAttribute("Type")?.endsWith(typeEnding)) {
      removeNode(link);
    }
  }
  return serializeXml(document);
}

function withoutOverride(source: string, partName: string) {
  const document = parseXml(source);
  for (const entry of children(rootOf(document), "Override")) {
    if (entry.getAttribute("PartName") === partName) {
      removeNode(entry);
    }
  }
  return serializeXml(document);
}

/** The workbook part with `fullCalcOnLoad` set on its calculation settings. */
function calculateOnLoad(source: string) {
  const document = parseXml(source);
  const root = rootOf(document);
  let settings = child(root, "calcPr");
  if (!settings) {
    // In the schema's order, calcPr follows the last of these there is.
    const after =
      child(root, "definedNames") ??
      child(root, "externalReferences") ??
      child(root, "functionGroups") ??
      child(root, "sheets");
    const siblings = children(root);
    const next = after ? siblings[siblings.indexOf(after) + 1] : siblings[0];
    settings = insert(root, "calcPr", next ?? null);
  }
  settings.setAttribute("fullCalcOnLoad", "1");
  return serializeXml(document);
}

function patchSheet(
  source: string,
  sheet: Worksheet,
  changes: CellChange[],
  styles: ReturnType<typeof styleWriter>,
) {
  const document = parseXml(source);
  const root = rootOf(document);
  const data = child(root, "sheetData");
  if (!data) {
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
      // A table's header row is also its column names in the table part, and
      // an array formula covers cells beyond its own; the rebuild keeps those
      // in step, the rewrite would not.
      if (
        headers.has(name) ||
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
      cells.set(name, element);
      bounds = bounds && {
        c0: Math.min(bounds.c0, col),
        c1: Math.max(bounds.c1, col),
        r0: Math.min(bounds.r0, row),
        r1: Math.max(bounds.r1, row),
      };
    }
    if (change.content || change.cache) {
      writeContent(sheet, element, row, col, !change.content);
    }
    const format = change.numberFormat
      ? ((
          sheet.getCellStyleAt(row, col) as
            | { numberFormat?: { formatString?: string } }
            | undefined
        )?.numberFormat?.formatString ?? "General")
      : undefined;
    styles.update(
      element,
      change.fill ? solidFill(sheet, row, col) : undefined,
      format,
    );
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
      const expanded = sheet.getFormulaAt(at.row, at.col);
      if (!expanded) {
        throw new NeedsRebuild();
      }
      formula.removeAttribute("t");
      formula.removeAttribute("si");
      formula.removeAttribute("ref");
      formula.textContent = expanded.replace(/^=/, "");
    }
  }

  if (bounds && dimension) {
    const start = cellName(bounds.r0, bounds.c0);
    const end = cellName(bounds.r1, bounds.c1);
    dimension.setAttribute("ref", start === end ? start : `${start}:${end}`);
  }
  return { bytes: serializeXml(document), formulas };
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
  let tables: unknown;
  try {
    tables = sheet.tables;
  } catch {
    return names;
  }
  for (const table of Array.isArray(tables) ? tables : []) {
    const { headerRowCount, reference } = table as {
      headerRowCount?: number;
      reference?: string;
    };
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
  const featuresBefore = sheetFeatures(before);
  const featuresAfter = sheetFeatures(after);
  for (const [feature, count] of featuresBefore) {
    if ((featuresAfter.get(feature) ?? 0) < count) {
      loses.add(feature);
    }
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

/** How many of each feature the worksheets have, by the name a person knows it by. */
function sheetFeatures(archive: Archive) {
  const counts = new Map<string, number>();
  const add = (feature: string, count: number) => {
    if (count > 0) {
      counts.set(feature, (counts.get(feature) ?? 0) + count);
    }
  };
  for (const [name, bytes] of archive.parts) {
    if (!/\/worksheets\/[^/]+\.xml$/i.test(name)) {
      continue;
    }
    const xml = text(bytes) ?? "";
    const count = (pattern: RegExp) => xml.match(pattern)?.length ?? 0;
    add("conditional formatting", count(/<(?:x14:)?cfRule\b/g));
    add("data validation", count(/<(?:x14:)?dataValidation\b/g));
    add(
      "headers and footers",
      count(/<(?:odd|even|first)(?:Header|Footer)\b/g),
    );
    add("sparklines", count(/<x14:sparkline\b/g));
    add("links", count(/<hyperlink\b/g));
    add("protected ranges", count(/<protectedRange\b/g));
  }
  return counts;
}
