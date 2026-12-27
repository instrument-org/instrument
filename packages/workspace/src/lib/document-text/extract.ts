import { runOfficeJob } from "../office-text/read-office.ts";
import { ZipPackage } from "../office/zip.ts";
import { runPdfJob } from "../pdf-pages/pdfium.ts";

/** Documents whose words are not in their bytes as text, by extension. */
export const DOCUMENT_KINDS = {
  docm: "Word",
  docx: "Word",
  dotm: "Word",
  dotx: "Word",
  epub: "e-book",
  odp: "OpenDocument",
  ods: "OpenDocument",
  odt: "OpenDocument",
  pdf: "PDF",
  potm: "PowerPoint",
  potx: "PowerPoint",
  ppsm: "PowerPoint",
  ppsx: "PowerPoint",
  pptm: "PowerPoint",
  pptx: "PowerPoint",
  xlsm: "Excel",
  xlsx: "Excel",
  xltm: "Excel",
  xltx: "Excel",
} as const;

/** Formats from before 2007, which only LibreOffice reads. */
export const OLDER_KINDS = ["doc", "ppt", "rtf", "xls"] as const;

export type DocumentText =
  | {
      /** Said of the file by its reader: what is hidden, what is missing. */
      summary: string;
      state: "read";
      text: string;
    }
  | { state: "locked" | "no-text" | "older" | "unreadable" };

/** The most one part of a zipped document may unpack to. */
const MAX_PART_BYTES = 256 * 1024 * 1024;

export const extensionOf = (file: string) =>
  /\.([^./\\]+)$/.exec(file)?.[1]?.toLowerCase() ?? "";

/**
 * All of a document's text. A line that starts `--- ` names the page, slide,
 * sheet or chapter the lines after it are on.
 */
export async function documentText(
  bytes: Uint8Array,
  filePath: string,
  wasmPath: string,
): Promise<DocumentText> {
  const read = await readAsKind(bytes, filePath, wasmPath);
  return read.state === "read"
    ? { ...read, text: searchable(read.text) }
    : read;
}

/** Text as a person would type what they look for in it. */
function searchable(text: string): string {
  return text
    .replaceAll(/\r\n?/g, "\n")
    .replaceAll("\u00A0", " ")
    .replaceAll("\u00AD", "")
    .replaceAll(/[\uFB00-\uFB06]/g, (ligature) => ligature.normalize("NFKC"));
}

async function readAsKind(
  bytes: Uint8Array,
  filePath: string,
  wasmPath: string,
): Promise<DocumentText> {
  const extension = extensionOf(filePath);
  if (extension === "pdf") {
    return pdfDocument(bytes, wasmPath);
  }
  if (extension === "epub" || extension.startsWith("od")) {
    return zippedDocument(bytes, extension);
  }
  const answer = runOfficeJob({
    asked: { limit: undefined, offset: undefined, room: Infinity },
    bytes,
    filePath,
    officeNote: "",
    slides: undefined,
  });
  if (answer.state === "read") {
    return answer.content.trim() === ""
      ? { state: "no-text" }
      : { state: "read", summary: answer.summary, text: answer.content };
  }
  return {
    state:
      answer.state === "locked" || answer.state === "older"
        ? answer.state
        : "unreadable",
  };
}

async function pdfDocument(
  bytes: Uint8Array,
  wasmPath: string,
): Promise<DocumentText> {
  const lines: string[] = [];
  const texts: string[] = [];
  let pages = 0;
  const answer = await runPdfJob(
    {
      kind: "text",
      pdf: bytes,
      ranges: [{ first: 1, last: Number.MAX_SAFE_INTEGER }],
      skip: 0,
      stopAt: Infinity,
      textLimit: Infinity,
    },
    wasmPath,
    (progress) => {
      if (progress.kind === "opened") {
        pages = progress.pageCount;
      } else if (progress.kind === "text") {
        texts.push(progress.text);
        lines.push(
          `--- Page ${progress.page} ---`,
          progress.text,
          ...progress.links.map(({ address }) => address),
        );
      }
    },
  );
  if (answer.state !== "done") {
    return { state: answer.state };
  }
  return texts.some((text) => text.trim() !== "")
    ? {
        state: "read",
        summary: `PDF, ${pages} ${pages === 1 ? "page" : "pages"}.`,
        text: lines.join("\n"),
      }
    : { state: "no-text" };
}

/** An e-book's chapters, or an OpenDocument file's paragraphs and cells. */
function zippedDocument(bytes: Uint8Array, extension: string): DocumentText {
  const zip = ZipPackage.read(bytes);
  const isBook = extension === "epub";
  if (
    zip.get("META-INF/manifest.xml")?.includes("encryption-data") === true ||
    (isBook && zip.has("META-INF/rights.xml"))
  ) {
    return { state: "locked" };
  }
  const parts = isBook
    ? zip.names().filter((name) => /\.x?html?$/i.test(name))
    : ["content.xml"];
  const text = parts
    .flatMap((part) => {
      const markup = zip.get(part, MAX_PART_BYTES);
      const lines = markup ? markupLines(markup) : [];
      return isBook && lines.length > 0 ? [`--- ${part} ---`, ...lines] : lines;
    })
    .join("\n");
  return text === ""
    ? { state: "no-text" }
    : { state: "read", summary: "", text };
}

/**
 * Markup as its lines of text, by pattern, since an e-book's pages are often
 * not well-formed XML.
 */
function markupLines(markup: Uint8Array): string[] {
  return (
    new TextDecoder()
      .decode(markup)
      .replaceAll(
        /<(script|style|head|office:automatic-styles)\b[\s\S]*?<\/\1>/gi,
        " ",
      )
      .replaceAll(/\s+/g, " ")
      .replaceAll(
        /<table:table [^>]*?table:name="([^"]*)"[^>]*>/g,
        '\n--- Sheet "$1" ---\n',
      )
      .replaceAll(
        /<draw:page [^>]*?draw:name="([^"]*)"[^>]*>/g,
        '\n--- Slide "$1" ---\n',
      )
      // A cell's paragraph stays on its row's line.
      .replaceAll(/(?:<\/text:p> ?)?<\/table:table-cell>/g, " | ")
      .replaceAll(/<(?:text:s|text:tab|text:line-break)\b[^>]*>/g, " ")
      .replaceAll(
        /<(?:\/(?:p|div|h\d|li|tr|blockquote|text:p|text:h|table:table-row)|br\s*\/?)>/gi,
        "\n",
      )
      .replaceAll(/<[^>]*>/g, "")
      .replaceAll(
        /&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi,
        (whole: string, dec?: string, hex?: string, name?: string) => {
          const code = dec
            ? Number(dec)
            : hex
              ? Number.parseInt(hex, 16)
              : undefined;
          if (code === undefined) {
            return ENTITIES[name?.toLowerCase() ?? ""] ?? whole;
          }
          return code <= 0x10_ff_ff ? String.fromCodePoint(code) : "";
        },
      )
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.replaceAll(/[\s|]/g, "") !== "")
  );
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: '"',
};
