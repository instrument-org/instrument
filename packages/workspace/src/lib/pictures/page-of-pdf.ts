import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { pdfiumWasmPath } from "./pdfium-wasm";
import { runPictureJob } from "./run-job";

/** How sharp a PDF's pages print on Windows, drawn as pictures: as a laser prints text. */
const PDF_PRINT_DPI = 300;

/**
 * Has `print` print a page of a PDF's pages as pictures, each the size of
 * its page, from a folder of its own that is gone once it answers:
 * Chromium's own PDF viewer prints a PDF scaled to the printable area, and a
 * page of pictures prints at its size like any other page.
 */
export async function withPageOfPdf<T>(
  pdf: Uint8Array,
  title: string,
  print: (page: string) => Promise<T>,
): Promise<T> {
  const pictures = await runPictureJob("pages", {
    dpi: PDF_PRINT_DPI,
    pdf,
    wasmPath: pdfiumWasmPath(),
  });
  const first = pictures[0];
  if (!first) {
    throw new Error("The PDF has no pages");
  }
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "instrument-print-"));
  try {
    const pages = await Promise.all(
      pictures.map(async (picture, index) => {
        const name = `page-${index + 1}.png`;
        await fs.writeFile(path.join(folder, name), picture.png);
        return `<img src="${name}" style="width:${picture.width}pt;height:${picture.height}pt">`;
      }),
    );
    const html = path.join(folder, "pages.html");
    await fs.writeFile(
      html,
      `<!doctype html><meta charset="utf-8"><title>${title}</title><style>@page { size: ${first.width}pt ${first.height}pt; margin: 0; } html, body { margin: 0; } img { display: block; break-after: page; }</style>${pages.join("")}`,
    );
    return await print(html);
  } finally {
    await fs.rm(folder, { force: true, recursive: true });
  }
}
