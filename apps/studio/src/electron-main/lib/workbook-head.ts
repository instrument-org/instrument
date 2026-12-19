import fs from "node:fs/promises";
import { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { createInflateRaw } from "node:zlib";

import { builtInFormat, formatNumber, general } from "./number-format";

/**
 * The top left of the sheet a workbook opens on, read for its thumbnail:
 * each cell's cached value as the sheet shows it, with the cell's bold,
 * italic, text color, fill and alignment. Nothing is calculated; a formula
 * shows the result the workbook was saved with, and one saved with none (as
 * some scripts write them) shows empty.
 *
 * The file may be any size and may have been made to hurt whatever reads it,
 * so nothing here reads it whole. The package's directory is read from its
 * end, and each part is inflated as a stream that stops at a cap or as soon
 * as it has what is shown: the sheet's first rows, and the shared strings up
 * to the last one those rows use. Values are found in the XML as text, with
 * no entities expanded but the five XML defines and numeric ones.
 *
 * Throws on anything it can't read (not a ZIP, ZIP64, encryption, a part
 * missing), which leaves the file to the system's thumbnailer.
 */

type CellStyle = {
  align?: "center" | "left" | "right";
  bold?: boolean;
  /** `#rrggbb`. */
  color?: string;
  /** `#rrggbb`. */
  fill?: string;
  italic?: boolean;
};

export type HeadCell = CellStyle & {
  /** Whether it is a number, which a sheet sets to the right unless told otherwise. */
  numeric: boolean;
  text: string;
};

export type WorkbookHead = {
  /** Rows from the first one with anything in it, every row as wide as the widest; empty cells are empty text. */
  rows: HeadCell[][];
};

/** How much of the sheet is read: more than a thumbnail shows, so hidden rows and columns still leave enough. */
export type HeadSize = { columns: number; rows: number };

/** What each kind of part may inflate to. */
const CAPS = {
  directory: 4 * 1024 * 1024,
  rels: 256 * 1024,
  /** The sheet's first rows; one with thousands of columns stops here. */
  sheet: 4 * 1024 * 1024,
  /** Read only as far as the last string shown. */
  strings: 16 * 1024 * 1024,
  styles: 4 * 1024 * 1024,
  theme: 1024 * 1024,
  workbook: 1024 * 1024,
} as const;
/** How many entries the package's directory may list. */
const MAX_ENTRIES = 20_000;
const READ_CHUNK = 64 * 1024;

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

type Entry = {
  compressedSize: number;
  method: number;
  offset: number;
};

export async function readWorkbookHead(
  hostPath: string,
  size: HeadSize,
): Promise<WorkbookHead> {
  const handle = await fs.open(hostPath, "r");
  try {
    const entries = await readDirectory(handle);
    const part = async (
      name: string,
      cap: number,
      enough?: (text: string) => boolean,
    ) => {
      const entry = entries.get(name);
      return entry ? readPart(handle, entry, cap, enough) : undefined;
    };
    const rootRels = await part("_rels/.rels", CAPS.rels);
    const workbookPath =
      (rootRels && officeDocument(rootRels)) ?? "xl/workbook.xml";
    const workbook = await part(workbookPath, CAPS.workbook);
    if (workbook === undefined) {
      throw new Error("no workbook part");
    }
    const workbookRels = await part(relsPath(workbookPath), CAPS.rels);
    const targets = workbookRels
      ? relationships(workbookRels, workbookPath)
      : new Map<string, { target: string; type: string }>();
    const sheetPath = openingSheet(workbook, targets);
    if (sheetPath === undefined) {
      throw new Error("no visible sheet");
    }
    const date1904 = /<(?:\w+:)?workbookPr\b[^>]*\bdate1904="(?:1|true)"/.test(
      workbook,
    );
    const target = (type: string) =>
      [...targets.values()].find((each) => each.type.endsWith(`/${type}`))
        ?.target;
    const sheet = await part(
      sheetPath,
      CAPS.sheet,
      countsTo(/<\/(?:\w+:)?row>/g, size.rows * 4),
    );
    if (sheet === undefined) {
      throw new Error("sheet part missing");
    }
    const raw = sheetRows(sheet, size);
    const lastString = Math.max(
      -1,
      ...raw.flatMap((row) =>
        row.flatMap((cell) => (cell?.type === "s" ? [Number(cell.value)] : [])),
      ),
    );
    const stringsPath = target("sharedStrings");
    const strings =
      lastString >= 0 && stringsPath
        ? sharedStrings(
            (await part(
              stringsPath,
              CAPS.strings,
              countsTo(/<\/(?:\w+:)?si>/g, lastString + 1),
            )) ?? "",
          )
        : [];
    const stylesPath = target("styles");
    const themePath = target("theme");
    const theme = themePath
      ? themeColors((await part(themePath, CAPS.theme)) ?? "")
      : [];
    const styles = stylesPath
      ? readStyles((await part(stylesPath, CAPS.styles)) ?? "", theme)
      : undefined;
    return { rows: shownRows(raw, strings, styles, date1904) };
  } finally {
    await handle.close();
  }
}

/**
 * Whether text that only grows has come to `target` matches of `pattern` (a
 * global one), each call reading on from where the last stopped.
 */
function countsTo(pattern: RegExp, target: number) {
  let found = 0;
  let from = 0;
  return (text: string) => {
    pattern.lastIndex = from;
    for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
      found += 1;
      from = pattern.lastIndex;
    }
    // A tag cut across two chunks is read whole next time.
    from = Math.max(from, text.length - 16);
    return found >= target;
  };
}

// --- The package ---------------------------------------------------------

async function readAt(handle: fs.FileHandle, position: number, length: number) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, position);
  return buffer.subarray(0, bytesRead);
}

/** The package's parts by name, from the central directory at its end. */
async function readDirectory(
  handle: fs.FileHandle,
): Promise<Map<string, Entry>> {
  const { size } = await handle.stat();
  // The end record is the last 22 bytes, before a comment of up to 64 KB.
  const tailLength = Math.min(size, 22 + 0xffff);
  const tail = await readAt(handle, size - tailLength, tailLength);
  let end = -1;
  for (let at = tail.length - 22; at >= 0; at--) {
    if (tail.readUInt32LE(at) === EOCD) {
      end = at;
      break;
    }
  }
  if (end < 0) {
    throw new Error("not a ZIP file");
  }
  const total = tail.readUInt16LE(end + 10);
  const directorySize = tail.readUInt32LE(end + 12);
  const directoryOffset = tail.readUInt32LE(end + 16);
  if (total === 0xffff || directoryOffset === 0xffffffff) {
    throw new Error("ZIP64 is not read here");
  }
  if (directorySize > CAPS.directory || total > MAX_ENTRIES) {
    throw new Error("the package lists too many parts");
  }
  const directory = await readAt(handle, directoryOffset, directorySize);
  const entries = new Map<string, Entry>();
  let at = 0;
  for (let index = 0; index < total; index++) {
    if (at + 46 > directory.length || directory.readUInt32LE(at) !== CENTRAL) {
      throw new Error("damaged ZIP directory");
    }
    if (directory.readUInt16LE(at + 8) & 1) {
      throw new Error("encrypted");
    }
    const nameLength = directory.readUInt16LE(at + 28);
    const length =
      46 +
      nameLength +
      directory.readUInt16LE(at + 30) +
      directory.readUInt16LE(at + 32);
    const name = directory.toString("utf8", at + 46, at + 46 + nameLength);
    entries.set(name.replace(/^\//, ""), {
      compressedSize: directory.readUInt32LE(at + 20),
      method: directory.readUInt16LE(at + 10),
      offset: directory.readUInt32LE(at + 42),
    });
    at += length;
  }
  return entries;
}

/**
 * A part as text, inflated only up to `cap` bytes, or until `enough` says
 * what has come so far is all that is needed. A part that would inflate past
 * the cap comes back cut there, which a crafted package that inflates to
 * gigabytes cannot get past. The inflating runs off the main thread.
 */
async function readPart(
  handle: fs.FileHandle,
  entry: Entry,
  cap: number,
  enough?: (text: string) => boolean,
): Promise<string> {
  const local = await readAt(handle, entry.offset, 30);
  if (local.length < 30 || local.readUInt32LE(0) !== LOCAL) {
    throw new Error("damaged ZIP entry");
  }
  const start =
    entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  const source = Readable.from(compressedChunks(handle, start, entry));
  if (entry.method === 0) {
    return collect(source, cap, enough);
  }
  if (entry.method !== 8) {
    throw new Error("unsupported ZIP compression");
  }
  return collect(source.pipe(createInflateRaw()), cap, enough, source);
}

async function* compressedChunks(
  handle: fs.FileHandle,
  start: number,
  entry: Entry,
) {
  for (let read = 0; read < entry.compressedSize;) {
    const chunk = await readAt(
      handle,
      start + read,
      Math.min(READ_CHUNK, entry.compressedSize - read),
    );
    if (chunk.length === 0) {
      return;
    }
    read += chunk.length;
    yield chunk;
  }
}

/** The stream's text up to `cap` bytes, or until `enough`; stops reading there. */
export async function collect(
  stream: Readable,
  cap: number,
  enough?: (text: string) => boolean,
  source?: Readable,
): Promise<string> {
  const decoder = new StringDecoder("utf8");
  let text = "";
  let bytes = 0;
  try {
    for await (const chunk of stream) {
      // A byte stream's chunks are Buffers, which Node's types leave as any.
      const buffer = chunk as Buffer;
      const room = cap - bytes;
      text += decoder.write(buffer.subarray(0, room));
      bytes += Math.min(buffer.length, room);
      if (bytes >= cap || enough?.(text)) {
        break;
      }
    }
  } catch (error) {
    // A part cut short still shows what came before the cut.
    if (text === "") {
      throw error;
    }
  } finally {
    stream.destroy();
    source?.destroy();
  }
  return text;
}

// --- XML as text ---------------------------------------------------------

function attribute(attributes: string, name: string): string | undefined {
  const found = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes);
  return found?.[1] === undefined ? undefined : decodeXml(found[1]);
}

const NAMED_ENTITIES = new Map([
  ["amp", "&"],
  ["apos", "'"],
  ["gt", ">"],
  ["lt", "<"],
  ["quot", '"'],
]);

function decodeXml(text: string): string {
  return text.replaceAll(
    /&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi,
    (whole, hex?: string, decimal?: string, named?: string) => {
      const code =
        hex === undefined
          ? decimal === undefined
            ? undefined
            : Number(decimal)
          : Number.parseInt(hex, 16);
      if (code !== undefined) {
        return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
      }
      return NAMED_ENTITIES.get(named?.toLowerCase() ?? "") ?? whole;
    },
  );
}

/** Every element named `name` (any namespace prefix), with its attributes and what is inside it. */
function* elements(xml: string, name: string) {
  const pattern = new RegExp(
    `<(?:\\w+:)?${name}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${name}>)`,
    "g",
  );
  for (const match of xml.matchAll(pattern)) {
    yield { attributes: match[1] ?? "", inner: match[2] ?? "" };
  }
}

/** The text of every `<t>` inside, joined: a rich string's runs read as one. */
function textOf(inner: string) {
  let text = "";
  // Phonetic runs are a reading aid, not the text.
  const plain = inner.replaceAll(
    /<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g,
    "",
  );
  for (const { inner: run } of elements(plain, "t")) {
    text += decodeXml(run);
  }
  return text;
}

function relsPath(partPath: string) {
  const slash = partPath.lastIndexOf("/");
  return `${partPath.slice(0, slash + 1)}_rels/${partPath.slice(slash + 1)}.rels`;
}

/** A relationship's target as a part name: relative to the part's folder, or from the package's root. */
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

function relationships(xml: string, from: string) {
  const found = new Map<string, { target: string; type: string }>();
  for (const { attributes } of elements(xml, "Relationship")) {
    const id = attribute(attributes, "Id");
    const target = attribute(attributes, "Target");
    if (
      id !== undefined &&
      target !== undefined &&
      attribute(attributes, "TargetMode") !== "External"
    ) {
      found.set(id, {
        target: resolveTarget(from, target),
        type: attribute(attributes, "Type") ?? "",
      });
    }
  }
  return found;
}

function officeDocument(rels: string) {
  for (const { target, type } of relationships(rels, "").values()) {
    if (type.endsWith("/officeDocument")) {
      return target;
    }
  }
  return;
}

/**
 * The worksheet Excel opens the workbook on: the first window's `activeTab`,
 * counted over every sheet, hidden ones included. Where that sheet is hidden
 * or has no cells, the first visible sheet, as Excel then shows.
 */
function openingSheet(
  workbook: string,
  targets: Map<string, { target: string; type: string }>,
) {
  const [view] = elements(workbook, "workbookView");
  const active = Number(attribute(view?.attributes ?? "", "activeTab") ?? 0);
  const sheets = [...elements(workbook, "sheet")].map(({ attributes }) => {
    const state = attribute(attributes, "state");
    const id = /\s\w+:id="([^"]*)"/.exec(attributes)?.[1];
    const found = id === undefined ? undefined : targets.get(id);
    return {
      // A chart sheet or a dialog sheet has no cells to show.
      target: found?.type.endsWith("/worksheet") ? found.target : undefined,
      visible: state !== "hidden" && state !== "veryHidden",
    };
  });
  const opening = sheets[active];
  if (opening?.visible && opening.target !== undefined) {
    return opening.target;
  }
  return sheets.find((sheet) => sheet.visible)?.target;
}

function sharedStrings(xml: string) {
  return [...elements(xml, "si")].map(({ inner }) => textOf(inner));
}

// --- The sheet -----------------------------------------------------------

type RawCell = { style: number; type: string; value: string };

/** A column's number from a cell reference's letters: A is 0. */
function columnOf(reference: string) {
  let column = 0;
  for (const char of reference) {
    const code = char.charCodeAt(0);
    if (code < 65 || code > 90) {
      break;
    }
    column = column * 26 + (code - 64);
  }
  return column - 1;
}

/** The sheet's first visible rows and columns, as written. */
function sheetRows(xml: string, size: HeadSize): (RawCell | undefined)[][] {
  const hidden = new Set<number>();
  const cols = /<(?:\w+:)?cols\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cols>/.exec(xml);
  for (const { attributes } of elements(cols?.[1] ?? "", "col")) {
    if (/^(?:1|true)$/.test(attribute(attributes, "hidden") ?? "")) {
      const min = Number(attribute(attributes, "min"));
      const max = Math.min(Number(attribute(attributes, "max")), min + 16_384);
      for (let column = min - 1; column < max; column++) {
        hidden.add(column);
      }
    }
  }
  const data = xml.slice(xml.search(/<(?:\w+:)?sheetData\b/));
  const rows: (RawCell | undefined)[][] = [];
  let nextRow = 0;
  for (const { attributes, inner } of elements(data, "row")) {
    if (rows.length >= size.rows) {
      break;
    }
    const number = Number(attribute(attributes, "r") ?? nextRow + 1) - 1;
    nextRow = number + 1;
    if (/^(?:1|true)$/.test(attribute(attributes, "hidden") ?? "")) {
      continue;
    }
    const cells: (RawCell | undefined)[] = [];
    let nextColumn = 0;
    for (const cell of elements(inner, "c")) {
      const reference = attribute(cell.attributes, "r");
      const column =
        reference === undefined
          ? nextColumn
          : columnOf(reference.toUpperCase());
      nextColumn = column + 1;
      if (column < 0 || hidden.has(column)) {
        continue;
      }
      const type = attribute(cell.attributes, "t") ?? "n";
      const value =
        type === "inlineStr"
          ? textOf(
              /<(?:\w+:)?is\b[^>]*>([\s\S]*?)<\/(?:\w+:)?is>/.exec(
                cell.inner,
              )?.[1] ?? "",
            )
          : decodeXml(
              /<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/.exec(
                cell.inner,
              )?.[1] ?? "",
            );
      // Hidden columns closed up, so the next shown sits beside the last.
      const shownAt = column - countBelow(hidden, column);
      if (shownAt >= size.columns) {
        break;
      }
      cells[shownAt] = {
        style: Number(attribute(cell.attributes, "s") ?? 0),
        type,
        value,
      };
    }
    rows.push(cells);
  }
  return rows;
}

function countBelow(hidden: Set<number>, column: number) {
  let below = 0;
  for (const each of hidden) {
    if (each < column) {
      below += 1;
    }
  }
  return below;
}

function shownRows(
  raw: (RawCell | undefined)[][],
  strings: string[],
  styles: Styles | undefined,
  date1904: boolean,
): HeadCell[][] {
  const rows = raw.map((row) =>
    Array.from(row, (cell) =>
      cell ? shownCell(cell, strings, styles, date1904) : undefined,
    ),
  );
  // From the first row and column with anything in them, as a thumbnail
  // would otherwise show an empty corner.
  const filled = (cell: HeadCell | undefined) =>
    cell !== undefined && (cell.text !== "" || cell.fill !== undefined);
  const firstRow = rows.findIndex((row) => row.some(filled));
  if (firstRow === -1) {
    return [];
  }
  let firstColumn = Infinity;
  let width = 0;
  for (const row of rows) {
    row.forEach((cell, column) => {
      if (filled(cell)) {
        firstColumn = Math.min(firstColumn, column);
        width = Math.max(width, column + 1);
      }
    });
  }
  return rows
    .slice(firstRow)
    .map((row) =>
      Array.from(
        { length: width - firstColumn },
        (_, index) => row[firstColumn + index] ?? { numeric: false, text: "" },
      ),
    );
}

function shownCell(
  cell: RawCell,
  strings: string[],
  styles: Styles | undefined,
  date1904: boolean,
): HeadCell {
  const format = styles?.formats[cell.style];
  const style = format?.style ?? {};
  if (cell.type === "s") {
    return {
      ...style,
      numeric: false,
      text: strings[Number(cell.value)] ?? "",
    };
  }
  if (cell.type === "b") {
    return {
      align: "center",
      ...style,
      numeric: false,
      text: cell.value === "1" ? "TRUE" : cell.value === "" ? "" : "FALSE",
    };
  }
  if (cell.type === "e") {
    return { align: "center", ...style, numeric: false, text: cell.value };
  }
  if (cell.type === "n" && cell.value !== "") {
    const number = Number(cell.value);
    if (!Number.isNaN(number)) {
      return {
        ...style,
        numeric: true,
        text: format
          ? formatNumber(number, format.code, date1904)
          : general(number),
      };
    }
  }
  return { ...style, numeric: false, text: cell.value };
}

// --- Styles --------------------------------------------------------------

type Styles = { formats: { code: string; style: CellStyle }[] };

/** The legacy palette an indexed color names. */
const INDEXED = [
  "000000",
  "FFFFFF",
  "FF0000",
  "00FF00",
  "0000FF",
  "FFFF00",
  "FF00FF",
  "00FFFF",
  "000000",
  "FFFFFF",
  "FF0000",
  "00FF00",
  "0000FF",
  "FFFF00",
  "FF00FF",
  "00FFFF",
  "800000",
  "008000",
  "000080",
  "808000",
  "800080",
  "008080",
  "C0C0C0",
  "808080",
  "9999FF",
  "993366",
  "FFFFCC",
  "CCFFFF",
  "660066",
  "FF8080",
  "0066CC",
  "CCCCFF",
  "000080",
  "FF00FF",
  "FFFF00",
  "00FFFF",
  "800080",
  "800000",
  "008080",
  "0000FF",
  "00CCFF",
  "CCFFFF",
  "CCFFCC",
  "FFFF99",
  "99CCFF",
  "FF99CC",
  "CC99FF",
  "FFCC99",
  "3366FF",
  "33CCCC",
  "99CC00",
  "FFCC00",
  "FF9900",
  "FF6600",
  "666699",
  "969696",
  "003366",
  "339966",
  "003300",
  "333300",
  "993300",
  "993366",
  "333399",
  "333333",
];

/** The theme's colors in the order a cell's `theme` index counts them. */
function themeColors(xml: string): string[] {
  const scheme =
    /<(?:\w+:)?clrScheme\b[^>]*>([\s\S]*?)<\/(?:\w+:)?clrScheme>/.exec(
      xml,
    )?.[1];
  if (!scheme) {
    return [];
  }
  const colors: string[] = [];
  for (const name of [
    "dk1",
    "lt1",
    "dk2",
    "lt2",
    "accent1",
    "accent2",
    "accent3",
    "accent4",
    "accent5",
    "accent6",
    "hlink",
    "folHlink",
  ]) {
    const inner =
      new RegExp(`<(?:\\w+:)?${name}>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(
        scheme,
      )?.[1] ?? "";
    colors.push(
      /\bval="([0-9a-f]{6})"/i.exec(
        /srgbClr[^>]*/.exec(inner)?.[0] ?? "",
      )?.[1] ??
        /\blastClr="([0-9a-f]{6})"/i.exec(inner)?.[1] ??
        "000000",
    );
  }
  // A cell counts the light and dark pairs the other way round.
  const [dk1 = "", lt1 = "", dk2 = "", lt2 = "", ...rest] = colors;
  return [lt1, dk1, lt2, dk2, ...rest];
}

/** A `<color>` or `<fgColor>`'s attributes as `#rrggbb`, or undefined for none or automatic. */
function colorOf(attributes: string, theme: string[]): string | undefined {
  const rgb = attribute(attributes, "rgb");
  const index = attribute(attributes, "indexed");
  const themed = attribute(attributes, "theme");
  let hex: string | undefined;
  if (rgb !== undefined && /^[0-9a-f]{6,8}$/i.test(rgb)) {
    hex = rgb.slice(-6);
  } else if (themed !== undefined) {
    hex = theme[Number(themed)];
  } else if (index !== undefined) {
    hex = INDEXED[Number(index)];
  }
  if (hex === undefined) {
    return;
  }
  const tint = Number(attribute(attributes, "tint") ?? 0);
  return `#${(tint ? tinted(hex, tint) : hex).toLowerCase()}`;
}

/** A color lightened or darkened by a tint, as Excel applies one to its luminance. */
function tinted(hex: string, tint: number) {
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map(
    (at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255,
  );
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const lightness = (max + min) / 2;
  const saturation =
    delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
  let sector = 0;
  if (delta !== 0) {
    sector =
      max === r
        ? (g - b) / delta
        : max === g
          ? (b - r) / delta + 2
          : (r - g) / delta + 4;
  }
  const hue = (((sector * 60) % 360) + 360) % 360;
  const tintedLightness =
    tint < 0 ? lightness * (1 + tint) : lightness * (1 - tint) + tint;
  const reach = saturation * Math.min(tintedLightness, 1 - tintedLightness);
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    return tintedLightness - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [0, 8, 4]
    .map((n) =>
      Math.round(Math.min(1, Math.max(0, channel(n))) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
}

function readStyles(xml: string, theme: string[]): Styles {
  const section = (name: string) =>
    new RegExp(
      `<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`,
    ).exec(xml)?.[1] ?? "";
  const codes = new Map<number, string>();
  for (const { attributes } of elements(section("numFmts"), "numFmt")) {
    const id = Number(attribute(attributes, "numFmtId"));
    const code = attribute(attributes, "formatCode");
    if (code !== undefined) {
      codes.set(id, code);
    }
  }
  const fonts = [...elements(section("fonts"), "font")].map(({ inner }) => {
    const on = (name: string) => {
      const found = new RegExp(`<(?:\\w+:)?${name}\\b([^>]*)/?>`).exec(inner);
      return found !== null && !/\bval="(?:0|false)"/.test(found[1] ?? "");
    };
    const color = new RegExp(`<(?:\\w+:)?color\\b([^>]*)/?>`).exec(inner);
    return {
      bold: on("b"),
      color: color ? colorOf(color[1] ?? "", theme) : undefined,
      italic: on("i"),
    };
  });
  const fills = [...elements(section("fills"), "fill")].map(({ inner }) => {
    const pattern = /<(?:\w+:)?patternFill\b([^>]*)>?/.exec(inner);
    if (attribute(pattern?.[1] ?? "", "patternType") !== "solid") {
      return;
    }
    const foreground = /<(?:\w+:)?fgColor\b([^>]*)\/?>/.exec(inner);
    return foreground ? colorOf(foreground[1] ?? "", theme) : undefined;
  });
  const formats = [...elements(section("cellXfs"), "xf")].map(
    ({ attributes, inner }) => {
      const id = Number(attribute(attributes, "numFmtId") ?? 0);
      const font = fonts[Number(attribute(attributes, "fontId") ?? 0)];
      const fill = fills[Number(attribute(attributes, "fillId") ?? 0)];
      const horizontal = attribute(
        /<(?:\w+:)?alignment\b([^>]*)/.exec(inner)?.[1] ?? "",
        "horizontal",
      );
      const style: CellStyle = {};
      if (font?.bold) {
        style.bold = true;
      }
      if (font?.italic) {
        style.italic = true;
      }
      if (font?.color) {
        style.color = font.color;
      }
      if (fill) {
        style.fill = fill;
      }
      if (
        horizontal === "center" ||
        horizontal === "left" ||
        horizontal === "right"
      ) {
        style.align = horizontal;
      }
      return { code: codes.get(id) ?? builtInFormat(id), style };
    },
  );
  return { formats };
}
