import { type PrintingService } from "@instrument-org/workspace/workspace-host-protocol";

import { pdfOfPage } from "@/electron-main/lib/print-preview";
import { printSilently } from "@/electron-main/lib/print-silently";

/** Chromium's PDFs and its printing on Windows for the `printers` commands. */
export function printingService(): PrintingService {
  return { pdfOfPage, printSilently };
}
