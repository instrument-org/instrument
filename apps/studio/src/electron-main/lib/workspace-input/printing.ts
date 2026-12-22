import { type WorkspaceInput } from "@instrument-org/workspace/electron";

import { pdfOfPage } from "@/electron-main/lib/print-preview";
import { printSilently } from "@/electron-main/lib/print-silently";

/** Chromium's PDFs and its printing on Windows for the `printers` commands. */
export function printingInput(): Pick<WorkspaceInput, "printing"> {
  return { printing: { pdfOfPage, printSilently } };
}
