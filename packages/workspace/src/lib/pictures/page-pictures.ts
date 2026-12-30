import type { WrappedPdfiumModule } from "@embedpdf/pdfium";

import fs from "node:fs/promises";

import { encodePng } from "./png.ts";

/** A channel this far from white is ink; paper-white noise is not. */
const INK_THRESHOLD = 250;

/** Channels this far apart are a color rather than a gray. */
const COLOR_SPREAD = 24;

/** PDFium's FPDF_ANNOT | FPDF_PRINTING: what prints, drawn as it prints. */
const RENDER_FLAGS = 0x01 | 0x8_00;

/** PDFium's FLAT_PRINT: a page as it prints. */
const FLATTEN_AS_PRINTED = 1;

/** A page of a PDF as a picture (`pagePictures`). */
export interface PagePicture {
  color: boolean;
  height: number;
  ink?: { bottom: number; left: number; right: number; top: number };
  png: Uint8Array;
  width: number;
}

let pdfium: Promise<WrappedPdfiumModule> | undefined;

/** PDFium, loaded once from its WebAssembly at `wasmPath`. */
function loadPdfium(wasmPath: string): Promise<WrappedPdfiumModule> {
  pdfium ??= (async () => {
    const { init } = await import("@embedpdf/pdfium");
    const wasmBinary = await fs.readFile(wasmPath);
    const module = await init({
      wasmBinary: wasmBinary.buffer.slice(
        wasmBinary.byteOffset,
        wasmBinary.byteOffset + wasmBinary.byteLength,
      ),
    });
    module.FPDF_InitLibrary();
    return module;
  })();
  return pdfium;
}

/** A page picture's ink box and color, read from its BGRA pixels. */
function readPixels(pixels: Uint8Array, width: number, height: number) {
  let color = false;
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const blue = pixels[at] ?? 255;
      const green = pixels[at + 1] ?? 255;
      const red = pixels[at + 2] ?? 255;
      if (
        blue >= INK_THRESHOLD &&
        green >= INK_THRESHOLD &&
        red >= INK_THRESHOLD
      ) {
        continue;
      }
      if (
        Math.max(red, green, blue) - Math.min(red, green, blue) >
        COLOR_SPREAD
      ) {
        color = true;
      }
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return {
    color,
    ink:
      right < 0
        ? undefined
        : { bottom: bottom + 1, left, right: right + 1, top },
  };
}

/**
 * A page with what is typed in its form boxes made part of it, since PDFium
 * leaves the boxes out of a picture. Loading it for the form first gives a box
 * that holds only a value a picture of that value.
 */
function printedPage(
  module: WrappedPdfiumModule,
  { doc, form, index }: { doc: number; form: number; index: number },
) {
  const page = module.FPDF_LoadPage(doc, index);
  module.FORM_OnAfterLoadPage(page, form);
  module.FORM_OnBeforeClosePage(page, form);
  module.FPDFPage_Flatten(page, FLATTEN_AS_PRINTED);
  module.FPDF_ClosePage(page);
  return module.FPDF_LoadPage(doc, index);
}

/**
 * Each page of a PDF as a PNG at `dpi`, drawn by PDFium (its WebAssembly at
 * `wasmPath`) as it prints, with its size in points, whether it has color,
 * and the box around its ink in points from the page's top left corner.
 */
export async function pagePictures({
  dpi,
  pdf,
  wasmPath,
}: {
  dpi: number;
  pdf: Uint8Array;
  wasmPath: string;
}): Promise<PagePicture[]> {
  const module = await loadPdfium(wasmPath);
  const heap = module.pdfium;
  // Emscripten's module has its memory as HEAPU8, which these typings leave
  // to the emscripten types Studio does not load. Read it at each use: the
  // memory grows, and growing replaces the array.
  const bytes = () => (heap as unknown as { HEAPU8: Uint8Array }).HEAPU8;
  const data = heap.wasmExports.malloc(pdf.byteLength);
  bytes().set(pdf, data);
  const doc = module.FPDF_LoadMemDocument(data, pdf.byteLength, "");
  const formInfo = module.PDFiumExt_OpenFormFillInfo();
  const form = doc
    ? module.PDFiumExt_InitFormFillEnvironment(doc, formInfo)
    : undefined;
  try {
    if (!doc || form === undefined) {
      throw new Error("The PDF couldn’t be read");
    }
    const scale = dpi / 72;
    const pages: PagePicture[] = [];
    const count = module.FPDF_GetPageCount(doc);
    for (let index = 0; index < count; index++) {
      const page = printedPage(module, { doc, form, index });
      const width = module.FPDF_GetPageWidthF(page);
      const height = module.FPDF_GetPageHeightF(page);
      const pixelWidth = Math.max(1, Math.round(width * scale));
      const pixelHeight = Math.max(1, Math.round(height * scale));
      const bitmap = module.FPDFBitmap_CreateEx(
        pixelWidth,
        pixelHeight,
        4,
        0,
        0,
      );
      try {
        module.FPDFBitmap_FillRect(
          bitmap,
          0,
          0,
          pixelWidth,
          pixelHeight,
          0xff_ff_ff_ff,
        );
        module.FPDF_RenderPageBitmap(
          bitmap,
          page,
          0,
          0,
          pixelWidth,
          pixelHeight,
          0,
          RENDER_FLAGS,
        );
        const start = module.FPDFBitmap_GetBuffer(bitmap);
        const pixels = bytes().slice(
          start,
          start + pixelWidth * pixelHeight * 4,
        );
        const { color, ink } = readPixels(pixels, pixelWidth, pixelHeight);
        pages.push({
          color,
          height,
          ...(ink
            ? {
                ink: {
                  bottom: ink.bottom / scale,
                  left: ink.left / scale,
                  right: ink.right / scale,
                  top: ink.top / scale,
                },
              }
            : {}),
          png: new Uint8Array(
            encodePng({ data: pixels, height: pixelHeight, width: pixelWidth }),
          ),
          width,
        });
      } finally {
        module.FPDFBitmap_Destroy(bitmap);
        module.FPDF_ClosePage(page);
      }
    }
    return pages;
  } finally {
    if (form !== undefined) {
      module.PDFiumExt_ExitFormFillEnvironment(form);
    }
    module.PDFiumExt_CloseFormFillInfo(formInfo);
    if (doc) {
      module.FPDF_CloseDocument(doc);
    }
    heap.wasmExports.free(data);
  }
}
