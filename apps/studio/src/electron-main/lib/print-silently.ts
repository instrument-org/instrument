import { type PageFiles } from "@instrument-org/workspace/workspace-host-protocol";
import { BrowserWindow, session } from "electron";
import { pathToFileURL } from "node:url";

import { confinePrintPages, setPrintPageFiles } from "./print-page-files";

/**
 * Printing with no dialog on Windows, where the agent's `printers` commands
 * print through Chromium rather than a system tool: Chromium lays each page
 * on the paper at its size, so a page sized to the paper prints at true
 * size, losing only what falls in the margins the printer can't print in.
 */

/** How long a page has to load and lay out before printing gives up. */
const PAGE_LOAD_TIMEOUT_MS = 20_000;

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
    confinePrintPages(printing);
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
 * Prints `file`, answering the files it asked for that are not among `files`:
 * with any left out, nothing went to the printer.
 */
export async function printSilently(job: {
  copies: number;
  file: string;
  files: PageFiles;
  pages?: string;
  paper?: { height: number; width: number };
  printer: string;
  sides?: "long" | "one" | "short";
}): Promise<{ leftOut: string[] }> {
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
  const leftOut = setPrintPageFiles(contents, job.files);
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => {
    event.preventDefault();
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error("The page didn’t load in time"));
      }, PAGE_LOAD_TIMEOUT_MS);
    });
    await Promise.race([
      (async () => {
        await window.loadURL(pathToFileURL(job.file).href);
        await contents.executeJavaScript(
          "document.fonts.ready.then(() => Promise.all([...document.images].map((image) => image.decode().catch(() => undefined))))",
        );
      })(),
      timeout,
    ]);
    if (leftOut().length > 0) {
      return { leftOut: leftOut() };
    }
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
    return { leftOut: [] };
  } finally {
    clearTimeout(timer);
    window.destroy();
  }
}
