import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { isPrintableFile } from "@/shared/print-file";
import { app, BrowserWindow, session, type WebContents } from "electron";

import { printWithHelper } from "./mac-native";

/**
 * How long a PDF has to load before printing gives up: also what a PDF that
 * forbids printing comes to, since it never says it is ready.
 */
const PDF_READY_TIMEOUT_MS = 20_000;

/** A picture fits the paper, as Preview prints one. */
const PICTURE_PRINT_CSS = `
  @page { margin: 0.5in; }
  html, body { margin: 0; height: 100%; background: white; }
  img { display: block; margin: auto; max-width: 100%; max-height: 100vh; object-fit: contain; }
`;

let sessionReady = false;

function printSession() {
  const printing = session.fromPartition("print-files");
  if (!sessionReady) {
    sessionReady = true;
    printing.setPermissionRequestHandler((_contents, _permission, callback) => {
      callback(false);
    });
    printing.setPermissionCheckHandler(() => false);
  }
  return printing;
}

/**
 * Resolves once the PDF in `contents` has loaded and allows printing.
 * Electron's `-pdf-ready-to-print` is the PDF plugin saying so; printing
 * before it prints blank pages.
 */
function pdfReady(contents: WebContents): Promise<void> {
  // The event is Electron's own and missing from its typings.
  const events: NodeJS.EventEmitter = contents;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new Error("The PDF didn’t load in time or doesn’t allow printing"),
      );
    }, PDF_READY_TIMEOUT_MS);
    events.once("-pdf-ready-to-print", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/**
 * Prints a PDF or picture on disk through the system's print dialog. On the
 * Mac the helper runs the dialog, since Chromium's stops every window of the
 * app until it closes. Elsewhere the file is loaded into a window no one
 * sees, as Chromium prints a PDF from its own viewer, so the printer gets the
 * file's own pages rather than a picture of the app's viewer. "canceled"
 * when the person closes the dialog.
 */
export async function printFile(
  hostPath: string,
): Promise<"canceled" | "printed"> {
  if (!isPrintableFile(hostPath)) {
    throw new Error("This kind of file can’t be printed");
  }
  if (process.platform === "darwin") {
    const result = await printWithHelper({
      file: hostPath,
      title: path.basename(hostPath),
    });
    if (result !== undefined) {
      return result;
    }
  }
  const isPdf = /\.pdf$/i.test(hostPath);
  const window = new BrowserWindow({
    focusable: false,
    show: false,
    skipTaskbar: true,
    webPreferences: {
      // A hidden window's timers are otherwise slowed, and the PDF viewer
      // draws on them.
      backgroundThrottling: false,
      contextIsolation: true,
      // Only the PDF viewer needs scripts; an SVG's own would run with the
      // network open.
      javascript: isPdf,
      nodeIntegration: false,
      plugins: isPdf,
      sandbox: true,
      session: printSession(),
    },
  });
  const contents = window.webContents;
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => {
    event.preventDefault();
  });
  try {
    const ready = isPdf ? pdfReady(contents) : Promise.resolve();
    // Settled with the load, so a load that fails first is the one reported.
    ready.catch(() => undefined);
    await window.loadURL(pathToFileURL(hostPath).href);
    if (!isPdf) {
      await contents.insertCSS(PICTURE_PRINT_CSS);
    }
    await ready;
    return await new Promise((resolve, reject) => {
      contents.print({ printBackground: true }, (success, failureReason) => {
        if (success) {
          resolve("printed");
        } else if (failureReason === "Print job canceled") {
          resolve("canceled");
        } else {
          reject(new Error(failureReason));
        }
      });
    });
  } finally {
    window.destroy();
  }
}

/** Countries whose paper is US Letter; the rest of the world uses A4. */
const LETTER_COUNTRIES = new Set(["CA", "CL", "CO", "MX", "PH", "US", "VE"]);

/**
 * Prints a web page through the system's print dialog. On the Mac the page
 * is laid out as a PDF on the region's paper and the helper runs the dialog,
 * fitting it to the paper chosen there, since Chromium's dialog stops every
 * window of the app until it closes. Elsewhere Chromium's own dialog.
 */
export async function printPage(
  contents: WebContents,
): Promise<"canceled" | "printed"> {
  if (process.platform === "darwin") {
    const folder = await fs.mkdtemp(
      path.join(os.tmpdir(), "instrument-print-"),
    );
    try {
      const file = path.join(folder, "page.pdf");
      const pageSize = LETTER_COUNTRIES.has(app.getLocaleCountryCode())
        ? "Letter"
        : "A4";
      await fs.writeFile(file, await contents.printToPDF({ pageSize }));
      const result = await printWithHelper({
        file,
        fit: true,
        title: contents.getTitle() || contents.getURL(),
      });
      if (result !== undefined) {
        return result;
      }
    } finally {
      await fs.rm(folder, { force: true, recursive: true });
    }
  }
  return new Promise((resolve, reject) => {
    contents.print({}, (success, failureReason) => {
      if (success) {
        resolve("printed");
      } else if (failureReason === "Print job canceled") {
        resolve("canceled");
      } else {
        reject(new Error(failureReason));
      }
    });
  });
}
