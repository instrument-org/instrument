import type { PageFiles } from "../../types";

/**
 * What the `printers` commands need of the app: Chromium to turn a page
 * into the PDF it prints, and on Windows to print a page.
 */
export interface WorkspacePrinting {
  /**
   * A page as the PDF Chromium prints from it: its CSS page size, no
   * margins of Chromium's own. `leftOut` names the files it asked for that
   * are not among `files`.
   */
  pdfOfPage: (
    hostPath: string,
    files: PageFiles,
  ) => Promise<{ leftOut: string[]; pdf: Uint8Array }>;
  /**
   * Prints an HTML page on Windows with no dialog, through Chromium, each
   * page laid on the paper at its size (`paper` in points), resolving once
   * Windows has the job. With any file it asked for in `leftOut`, nothing
   * went to the printer.
   */
  printSilently: (job: {
    copies: number;
    file: string;
    files: PageFiles;
    /** Which pages, as 1, 1-3 or 1,3-4; all when absent. */
    pages?: string;
    paper?: { height: number; width: number };
    printer: string;
    sides?: "long" | "one" | "short";
  }) => Promise<{ leftOut: string[] }>;
}
