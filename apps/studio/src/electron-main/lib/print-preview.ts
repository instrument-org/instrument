import { type PageFiles } from "@instrument-org/workspace/workspace-host-protocol";
import { BrowserWindow, session } from "electron";
import { pathToFileURL } from "node:url";

import { confinePrintPages, setPrintPageFiles } from "./print-page-files";

/** What the agent's `printers` commands need of Chromium: a page as the PDF it prints from it. */

/** How long a page has to load and lay out before making its PDF gives up. */
const PAGE_LOAD_TIMEOUT_MS = 20_000;

let sessionReady = false;

/** Pages load from disk alone: no network, no permissions. */
function previewSession() {
  const preview = session.fromPartition("print-preview");
  if (!sessionReady) {
    sessionReady = true;
    preview.setPermissionRequestHandler((_contents, _permission, callback) => {
      callback(false);
    });
    preview.setPermissionCheckHandler(() => false);
    confinePrintPages(preview);
  }
  return preview;
}

/**
 * The PDF Chromium makes of an HTML page on disk, sized by its CSS `@page`
 * rule and with no margins of Chromium's own, so a page laid out at Letter
 * size is a Letter page with everything where the CSS put it. `leftOut` names
 * the files the page asked for that are not among `files`.
 */
export async function pdfOfPage(
  hostPath: string,
  files: PageFiles,
): Promise<{ leftOut: string[]; pdf: Uint8Array }> {
  const window = new BrowserWindow({
    focusable: false,
    show: false,
    skipTaskbar: true,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      session: previewSession(),
    },
  });
  const contents = window.webContents;
  const leftOut = setPrintPageFiles(contents, files);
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
        await window.loadURL(pathToFileURL(hostPath).href);
        await contents.executeJavaScript(
          "document.fonts.ready.then(() => true)",
        );
      })(),
      timeout,
    ]);
    const pdf = new Uint8Array(
      await contents.printToPDF({
        margins: { bottom: 0, left: 0, right: 0, top: 0 },
        preferCSSPageSize: true,
        printBackground: true,
      }),
    );
    return { leftOut: leftOut(), pdf };
  } finally {
    clearTimeout(timer);
    window.destroy();
  }
}
