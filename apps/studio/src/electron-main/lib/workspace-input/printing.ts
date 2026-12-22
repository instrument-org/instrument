import { type WorkspaceInput } from "@instrument-org/workspace/electron";

import { pagePictures, pdfOfPage } from "@/electron-main/lib/print-preview";
import { printSilently } from "@/electron-main/lib/print-silently";

/** Chromium's PDFs and PDFium's page pictures for the `printers` commands. */
export function printingInput(): Pick<WorkspaceInput, "printing"> {
  return { printing: { pagePictures, pdfOfPage, printSilently } };
}
