import {
  configure,
  type FileEntry,
  TextReader,
  TextWriter,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipReader,
  ZipWriter,
} from "@zip.js/zip.js";

import { withBoundedReferences } from "./xlsx-formulas";

// zip.js starts its workers from a blob URL the renderer's CSP refuses
// (archive.ts), so it inflates on the calling thread.
configure({ useWebWorkers: false });

/**
 * A workbook's bytes with every relationship target made relative, as the
 * spreadsheet engine reads them.
 *
 * Absolute targets (`Target="/xl/drawings/drawing1.xml"`) are valid OPC and
 * are what openpyxl, and so pandas, writes; the engine resolves only relative
 * ones and silently drops the chart, image, comment or table an absolute one
 * points at. A workbook with none comes back as it was, unread past its
 * `.rels` parts, and so does one that is not a zip at all: a legacy `.xls`
 * or `.xlt` is an OLE compound file, which the engine reads as it is.
 */
export async function withRelativeTargets(bytes: Uint8Array) {
  return withParts(bytes, async (names, read) => {
    const written = new Map<string, string>();
    for (const name of names.filter((each) => each.endsWith(".rels"))) {
      written.set(name, relativeTargets(name, await read(name)));
    }
    return written;
  });
}

/**
 * A workbook's bytes with the whole columns and rows its formulas and names
 * refer to (`A:A`, `1:1`) given an end, without which the engine calculates
 * them as errors. `withWholeReferences` reads a formula back as it was.
 */
async function withCalculableReferences(bytes: Uint8Array) {
  return withParts(bytes, async (names, read) => {
    const parts = new Map<string, string>();
    for (const name of names) {
      if (/\/worksheets\/[^/]+\.xml$|(?:^|\/)workbook\.xml$/.test(name)) {
        parts.set(name, await read(name));
      }
    }
    const lastRow = Math.max(0, ...[...parts.values()].map(lastRowOf));
    return new Map(
      [...parts].map(([name, xml]) => [
        name,
        mapFormulas(xml, (formula) => withBoundedReferences(formula, lastRow)),
      ]),
    );
  });
}

/** The bytes the engine is handed for a workbook opened to edit. */
export async function forEngine(bytes: Uint8Array) {
  return withCalculableReferences(await withRelativeTargets(bytes));
}

function lastRowOf(sheet: string) {
  const at = sheet.lastIndexOf("<row ");
  return at === -1
    ? 0
    : Number(/\sr="(\d+)"/.exec(sheet.slice(at, at + 400))?.[1] ?? 0);
}

/**
 * A worksheet's or the workbook's XML with each formula and defined name that
 * `rewrite` changes. The names Excel keeps for itself (print titles, which are
 * whole rows) are left as they are.
 */
export function mapFormulas(xml: string, rewrite: (formula: string) => string) {
  return xml.replaceAll(
    /(<(f|definedName)\b(?:[^>]*[^/>])?>)([^<]*:[^<]*)(?=<\/\2>)/g,
    (whole, open: string, _tag: string, written: string) => {
      if (/\sname="_xlnm\./.test(open)) {
        return whole;
      }
      const formula = decodeXml(written);
      const next = rewrite(formula);
      return next === formula ? whole : `${open}${encodeXml(next)}`;
    },
  );
}

const ENTITIES = { amp: "&", apos: "'", gt: ">", lt: "<", quot: '"' };

function decodeXml(source: string) {
  return source.replaceAll(
    /&(?:#x([0-9a-f]+)|#(\d+)|(amp|apos|gt|lt|quot));/gi,
    (_whole, hex?: string, decimal?: string, name?: string) =>
      name
        ? ENTITIES[name as keyof typeof ENTITIES]
        : String.fromCodePoint(
            hex ? Number.parseInt(hex, 16) : Number(decimal),
          ),
  );
}

/** Text as an XML element has it. */
export function encodeXml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * The package with the parts `rewrite` gives other text for. One it changes
 * nothing in comes back as it was, and so does anything that is no zip.
 */
async function withParts(
  bytes: Uint8Array,
  rewrite: (
    names: string[],
    read: (name: string) => Promise<string>,
  ) => Promise<Map<string, string>>,
) {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    return bytes;
  }
  const reader = new ZipReader(new Uint8ArrayReader(bytes));
  try {
    const entries = (await reader.getEntries()).filter(
      (entry): entry is FileEntry => !entry.directory,
    );
    const was = new Map<string, string>();
    const written = await rewrite(
      entries.map((entry) => entry.filename),
      async (name) => {
        const entry = entries.find((each) => each.filename === name);
        const text = (await entry?.getData(new TextWriter())) ?? "";
        was.set(name, text);
        return text;
      },
    );
    if ([...written].every(([name, text]) => was.get(name) === text)) {
      return bytes;
    }
    // Stored rather than deflated: the copy is only read, once, in memory.
    const writer = new ZipWriter(new Uint8ArrayWriter(), { level: 0 });
    for (const entry of entries) {
      const text = written.get(entry.filename);
      await writer.add(
        entry.filename,
        text === undefined
          ? new Uint8ArrayReader(await entry.getData(new Uint8ArrayWriter()))
          : new TextReader(text),
      );
    }
    return await writer.close();
  } finally {
    await reader.close();
  }
}

/** A `.rels` part with each absolute internal target rewritten relative to the part that owns it. */
export function relativeTargets(relsPath: string, xml: string) {
  // `xl/worksheets/_rels/sheet1.xml.rels` belongs to `xl/worksheets/sheet1.xml`,
  // whose targets resolve against `xl/worksheets/`.
  const from = relsPath
    .replace(/(^|\/)_rels\/[^/]+$/, "$1")
    .split("/")
    .filter(Boolean);
  return xml.replaceAll(/<Relationship\b[^>]*>/g, (element) => {
    if (/\bTargetMode="External"/.test(element)) {
      return element;
    }
    return element.replace(
      /(\bTarget=")\/([^"]+)(")/,
      (_match, head: string, target: string, tail: string) => {
        const to = target.split("/");
        let shared = 0;
        while (
          shared < from.length &&
          shared < to.length - 1 &&
          from[shared] === to[shared]
        ) {
          shared += 1;
        }
        const up = from.slice(shared).map(() => "..");
        return `${head}${[...up, ...to.slice(shared)].join("/")}${tail}`;
      },
    );
  });
}
