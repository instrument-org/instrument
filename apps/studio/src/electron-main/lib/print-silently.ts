import { BrowserWindow, session } from "electron";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { pagePictures } from "./print-preview";

/**
 * Printing with no dialog on Windows, where the agent's `printers` commands
 * print through Chromium rather than a system tool: Chromium lays each page
 * on the paper at its size, so a page sized to the paper prints at true
 * size, losing only what falls in the margins the printer can't print in.
 */

/** How long a page has to load and lay out before printing gives up. */
const PAGE_LOAD_TIMEOUT_MS = 20_000;

/** How sharp a PDF's pages print, drawn as pictures: as a laser prints text. */
const PDF_PRINT_DPI = 300;

/** Microns per point, the unit Electron takes a custom paper size in. */
const MICRONS_PER_POINT = 25_400 / 72;

const DUPLEX = {
  long: "longEdge",
  one: "simplex",
  short: "shortEdge",
} as const;

let sessionReady = false;

/** Pages load from disk alone: no network, no permissions. */
function printSession() {
  const printing = session.fromPartition("print-silently");
  if (!sessionReady) {
    sessionReady = true;
    printing.setPermissionRequestHandler((_contents, _permission, callback) => {
      callback(false);
    });
    printing.setPermissionCheckHandler(() => false);
    printing.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: !/^(?:file|data|blob):/.test(details.url) });
    });
  }
  return printing;
}

/** `1,3-4` as Electron's zero-based page ranges. */
function pageRangesOf(pages: string): { from: number; to: number }[] {
  return pages.split(",").map((part) => {
    const [from = 1, to = from] = part.split("-").map(Number);
    return { from: from - 1, to: to - 1 };
  });
}

/**
 * A page that prints a PDF's pages as pictures, each the size of its page:
 * Chromium's own PDF viewer prints a PDF scaled to the printable area, and
 * a page of pictures prints at its size like any other page.
 */
async function pageOfPdf(pdfPath: string, folder: string): Promise<string> {
  const pictures = await pagePictures(
    new Uint8Array(await fs.readFile(pdfPath)),
    PDF_PRINT_DPI,
  );
  const first = pictures[0];
  if (!first) {
    throw new Error("The PDF has no pages");
  }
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
    `<!doctype html><meta charset="utf-8"><title>${path.basename(pdfPath)}</title><style>@page { size: ${first.width}pt ${first.height}pt; margin: 0; } html, body { margin: 0; } img { display: block; break-after: page; }</style>${pages.join("")}`,
  );
  return html;
}

export async function printSilently(job: {
  copies: number;
  file: string;
  pages?: string;
  paper?: { height: number; width: number };
  printer: string;
  sides?: "long" | "one" | "short";
}): Promise<void> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "instrument-print-"));
  const window = new BrowserWindow({
    focusable: false,
    show: false,
    skipTaskbar: true,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      session: printSession(),
    },
  });
  const contents = window.webContents;
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => {
    event.preventDefault();
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    const page = /\.pdf$/i.test(job.file)
      ? await pageOfPdf(job.file, folder)
      : job.file;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error("The page didn’t load in time"));
      }, PAGE_LOAD_TIMEOUT_MS);
    });
    await Promise.race([
      (async () => {
        await window.loadURL(pathToFileURL(page).href);
        await contents.executeJavaScript(
          "document.fonts.ready.then(() => Promise.all([...document.images].map((image) => image.decode().catch(() => undefined))))",
        );
      })(),
      timeout,
    ]);
    await new Promise<void>((resolve, reject) => {
      contents.print(
        {
          copies: job.copies,
          deviceName: job.printer,
          margins: { marginType: "none" },
          ...(job.pages ? { pageRanges: pageRangesOf(job.pages) } : {}),
          ...(job.paper
            ? {
                pageSize: {
                  height: Math.round(job.paper.height * MICRONS_PER_POINT),
                  width: Math.round(job.paper.width * MICRONS_PER_POINT),
                },
              }
            : {}),
          ...(job.sides ? { duplexMode: DUPLEX[job.sides] } : {}),
          printBackground: true,
          silent: true,
        },
        (success, failureReason) => {
          if (success) {
            resolve();
          } else {
            reject(new Error(failureReason || "The printer refused the job"));
          }
        },
      );
    });
  } finally {
    clearTimeout(timer);
    window.destroy();
    await fs.rm(folder, { force: true, recursive: true });
  }
}
