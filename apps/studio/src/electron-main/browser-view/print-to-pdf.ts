import type { Protocol } from "devtools-protocol";

import type { BrowserEntry } from "./entry";

import { withoutAgentPointer } from "./agent-pointer";
import { log } from "./log";

// Electron's debugger protocol does not expose Page.printToPDF. The native
// webContents.printToPDF() prints it, with the agent's pointer hidden, and
// the workspace turns its bytes into the CDP answer (`answerCapture`).
//
// The page decides its own paper: agent-browser's CLI sends
// `preferCSSPageSize: false` on every print, which would shrink a page that
// sets `@page { size: A4 }` onto Letter, and a page with no `@page` size
// prints on Letter either way. Every PDF is also tagged, so a screen reader
// can read it, and carries bookmarks built from its headings.
export async function printPageToPDF(
  entry: BrowserEntry,
  params: unknown,
): Promise<Uint8Array> {
  const p = (params ?? {}) as Protocol.Page.PrintToPDFRequest;
  try {
    const data = await withoutAgentPointer(entry, async () =>
      entry.webContents?.printToPDF({
        generateDocumentOutline: true,
        generateTaggedPDF: true,
        landscape: p.landscape === true,
        preferCSSPageSize: true,
        printBackground: p.printBackground !== false,
      }),
    );
    if (!data) {
      throw new Error("webContents unavailable");
    }
    return data;
  } catch (error) {
    log.error(
      `printToPDF error targetId=${entry.targetId} error=${String(error)}`,
    );
    throw error;
  }
}
