import { init, type WrappedPdfiumModule } from "@embedpdf/pdfium";
import fs from "node:fs/promises";
import { crc32, deflateSync } from "node:zlib";

// With its extension, since a test runs the worker in Node from source.
import { imageViewSize, PREVIEW_LIMITS } from "../image-view-size.ts";

/** Pages by number, the first being 1, both ends included. */
export interface PageRange {
  first: number;
  last: number;
}

/** Which pages of a PDF to go through, and where to pick up again. */
interface PagesWanted {
  pdf: Uint8Array;
  /** Pages past the document's last are left out. */
  ranges: PageRange[];
  /** How many of the pages wanted to pass over, for a job taken up again. */
  skip: number;
  /** No page is started after this moment (`Date.now()`). */
  stopAt: number;
}

export type PdfJob =
  | (PagesWanted & {
      kind: "draw";
      /** How many times larger than a model is shown a page. */
      scale: number;
    })
  | (PagesWanted & {
      kind: "text";
      /** Stops after the page that takes the text past this many characters. */
      textLimit: number;
    });

/** Addresses a page's words link to, which neither text nor picture shows. */
interface PageLink {
  address: string;
  text: string;
}

export type PdfPage =
  | {
      kind: "drawn";
      /** The size a model is shown the page at, before `scale`. */
      height: number;
      page: number;
      png: Uint8Array;
      width: number;
    }
  | {
      /** Whether there was more text than is given of one page. */
      cut: boolean;
      kind: "text";
      links: PageLink[];
      page: number;
      /** The page's own text, empty for a scan. */
      text: string;
    };

/** What a job says as it goes: how many pages there are, then each page. */
export type PdfProgress = PdfPage | { kind: "opened"; pageCount: number };

export type PdfAnswer =
  | { state: "done" }
  /** Encrypted, and not with an empty password. */
  | { state: "locked" }
  /** PDFium found no document in the bytes. */
  | { state: "unreadable" };

/** The pages of a document `ranges` name, each once, in order. */
export function pagesIn(ranges: PageRange[], pageCount: number): number[] {
  const pages = new Set<number>();
  for (const { first, last } of ranges) {
    for (let page = first; page <= Math.min(last, pageCount); page++) {
      pages.add(page);
    }
  }
  return [...pages].toSorted((a, b) => a - b);
}

/** PDFium's FPDF_ERR_PASSWORD. */
const ERROR_PASSWORD = 4;
/** PDFium's FLAT_NORMALDISPLAY: a page as it shows on a screen. */
const FLATTEN_AS_SHOWN = 0;
/** PDFium's FPDF_ANNOT: notes and highlights drawn with the page. */
const DRAW_ANNOTATIONS = 0x01;
/** The most of one page's text a model is sent. */
const MAX_PAGE_TEXT = 20_000;
/** The most of one page's links a model is told. */
const MAX_PAGE_LINKS = 40;

/**
 * Opens a PDF and goes through the pages asked for, saying each as it is done,
 * so a page that never finishes or fails costs none of those before it. A
 * PDFium of its own per job, which takes about 10 ms to start, so nothing one
 * file does to it reaches the next and its memory goes with it.
 */
export async function runPdfJob(
  job: PdfJob,
  wasmPath: string,
  say: (progress: PdfProgress) => void,
): Promise<PdfAnswer> {
  const wasm = await fs.readFile(wasmPath);
  const pdfium = await init({
    wasmBinary: wasm.buffer.slice(
      wasm.byteOffset,
      wasm.byteOffset + wasm.byteLength,
    ),
  });
  pdfium.PDFiumExt_Init();
  const document = pdfium.FPDF_LoadMemDocument(
    copyIn(pdfium, job.pdf),
    job.pdf.byteLength,
    "",
  );
  if (!document) {
    return {
      state:
        pdfium.FPDF_GetLastError() === ERROR_PASSWORD ? "locked" : "unreadable",
    };
  }
  const pageCount = pdfium.FPDF_GetPageCount(document);
  if (pageCount === 0) {
    return { state: "unreadable" };
  }
  say({ kind: "opened", pageCount });
  const form = pdfium.PDFiumExt_InitFormFillEnvironment(
    document,
    pdfium.PDFiumExt_OpenFormFillInfo(),
  );
  let characters = 0;
  for (const page of pagesIn(job.ranges, pageCount).slice(job.skip)) {
    if (Date.now() > job.stopAt) {
      break;
    }
    // Before the page is flattened, which takes its links off.
    const links =
      job.kind === "text" ? linksOf(pdfium, document, page - 1) : [];
    const handle = flattenedPage(pdfium, { document, form }, page - 1);
    if (!handle) {
      throw new Error(`Page ${page} could not be opened`);
    }
    if (job.kind === "draw") {
      say({ kind: "drawn", page, ...drawPage(pdfium, handle, job.scale) });
    } else {
      const { cut, text } = textOf(pdfium, handle);
      say({
        cut,
        kind: "text",
        links,
        page,
        text,
      });
      characters += text.length;
    }
    pdfium.FPDF_ClosePage(handle);
    if (job.kind === "text" && characters > job.textLimit) {
      break;
    }
  }
  return { state: "done" };
}

/** PDFium's handles for a document and for the form in it. */
interface OpenPdf {
  document: number;
  form: number;
}

/**
 * A page with what is typed in its form boxes made part of it: PDFium draws,
 * reads and copies a page without them otherwise.
 */
function flattenedPage(
  pdfium: WrappedPdfiumModule,
  { document, form }: OpenPdf,
  index: number,
) {
  const page = pdfium.FPDF_LoadPage(document, index);
  // Gives a box that holds only a value a picture of it to flatten.
  pdfium.FORM_OnAfterLoadPage(page, form);
  pdfium.FORM_OnBeforeClosePage(page, form);
  pdfium.FPDFPage_Flatten(page, FLATTEN_AS_SHOWN);
  pdfium.FPDF_ClosePage(page);
  return pdfium.FPDF_LoadPage(document, index);
}

function drawPage(pdfium: WrappedPdfiumModule, page: number, scale: number) {
  // Far past the budget, so it comes back down to the largest size a model
  // is shown a page of this shape at.
  const shown = imageViewSize({
    height: Math.max(1, Math.round(pdfium.FPDF_GetPageHeightF(page) * 100)),
    limits: PREVIEW_LIMITS,
    width: Math.max(1, Math.round(pdfium.FPDF_GetPageWidthF(page) * 100)),
  });
  const height = shown.height * scale;
  const width = shown.width * scale;
  const bitmap = pdfium.FPDFBitmap_CreateEx(width, height, 4, 0, 0);
  if (!bitmap) {
    throw new Error("There was no memory to draw the page in");
  }
  pdfium.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xff_ff_ff_ff);
  pdfium.FPDF_RenderPageBitmap(
    bitmap,
    page,
    0,
    0,
    width,
    height,
    0,
    DRAW_ANNOTATIONS,
  );
  const start = pdfium.FPDFBitmap_GetBuffer(bitmap);
  const png = pngOf(
    heapOf(pdfium).subarray(start, start + width * height * 4),
    width,
    height,
  );
  pdfium.FPDFBitmap_Destroy(bitmap);
  return { ...shown, png };
}

function textOf(pdfium: WrappedPdfiumModule, page: number) {
  const textPage = pdfium.FPDFText_LoadPage(page);
  const count = Math.max(0, pdfium.FPDFText_CountChars(textPage));
  const length = Math.min(count, MAX_PAGE_TEXT);
  // UTF-16, and the zero that ends it.
  const at = pdfium.pdfium.wasmExports.malloc((length + 1) * 2);
  pdfium.FPDFText_GetText(textPage, 0, length, at);
  const text = utf16At(pdfium, at, length);
  pdfium.pdfium.wasmExports.free(at);
  pdfium.FPDFText_ClosePage(textPage);
  return { cut: count > length, text };
}

function utf16At(pdfium: WrappedPdfiumModule, at: number, length: number) {
  return Buffer.from(heapOf(pdfium).slice(at, at + length * 2))
    .toString("utf16le")
    .replaceAll("\r\n", "\n")
    .trim();
}

/** The page's links whose address is not the words they are on. */
function linksOf(
  pdfium: WrappedPdfiumModule,
  document: number,
  index: number,
): PageLink[] {
  const page = pdfium.FPDF_LoadPage(document, index);
  if (!page) {
    return [];
  }
  const { free, malloc } = pdfium.pdfium.wasmExports;
  const memory = () => new DataView(heapOf(pdfium).buffer);
  const links: PageLink[] = [];
  const textPage = pdfium.FPDFText_LoadPage(page);
  // Four floats of a rectangle, the place reached in the list, and a link.
  const at = malloc(24);
  memory().setUint32(at + 16, 0, true);
  while (
    links.length < MAX_PAGE_LINKS &&
    pdfium.FPDFLink_Enumerate(page, at + 16, at + 20)
  ) {
    const link = memory().getUint32(at + 20, true);
    const action = pdfium.FPDFLink_GetAction(link);
    const size = action
      ? pdfium.FPDFAction_GetURIPath(document, action, 0, 0)
      : 0;
    if (size <= 1 || !pdfium.FPDFLink_GetAnnotRect(link, at)) {
      continue;
    }
    const uri = malloc(size);
    pdfium.FPDFAction_GetURIPath(document, action, uri, size);
    const address = Buffer.from(
      heapOf(pdfium).slice(uri, uri + size - 1),
    ).toString("utf8");
    free(uri);
    const [left = 0, top = 0, right = 0, bottom = 0] = [0, 4, 8, 12].map(
      (offset) => memory().getFloat32(at + offset, true),
    );
    const length = pdfium.FPDFText_GetBoundedText(
      textPage,
      left,
      top,
      right,
      bottom,
      0,
      0,
    );
    const words = malloc((length + 1) * 2);
    pdfium.FPDFText_GetBoundedText(
      textPage,
      left,
      top,
      right,
      bottom,
      words,
      length,
    );
    const text = utf16At(pdfium, words, length).replaceAll(/[\s\0]+/g, " ");
    free(words);
    if (address !== text && !links.some((each) => each.address === address)) {
      links.push({ address, text });
    }
  }
  free(at);
  pdfium.FPDFText_ClosePage(textPage);
  pdfium.FPDF_ClosePage(page);
  return links;
}

function copyIn(pdfium: WrappedPdfiumModule, bytes: Uint8Array): number {
  const at = pdfium.pdfium.wasmExports.malloc(bytes.byteLength);
  heapOf(pdfium).set(bytes, at);
  return at;
}

/**
 * PDFium's memory, which its typings leave to emscripten types this package
 * does not load. Read at each use: it grows, and growing replaces the array.
 */
function heapOf(pdfium: WrappedPdfiumModule): Uint8Array {
  return (pdfium.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_RGB = 2;

/** PDFium's BGRA pixels, opaque since the page was filled white, as a PNG. */
function pngOf(pixels: Uint8Array, width: number, height: number): Buffer {
  const rows = Buffer.alloc(height * (width * 3 + 1));
  let to = 0;
  for (let y = 0; y < height; y++) {
    // Each row opens with its filter, none.
    to++;
    for (let from = y * width * 4; from < (y + 1) * width * 4; from += 4) {
      rows[to++] = pixels[from + 2] ?? 0;
      rows[to++] = pixels[from + 1] ?? 0;
      rows[to++] = pixels[from] ?? 0;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = PNG_RGB;
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(rows)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.byteLength);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, check]);
}
