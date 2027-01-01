/** The `darkline` command's description in the bash tool. */
export const DARKLINE_COMMAND = {
  description:
    "PDFs: search, export to Markdown or Excel with tables, OCR, fill forms, redact, merge, split, edit text, render pages. Use it ahead of Python PDF libraries for anything on an existing PDF except reading it, which is `read_file`.",
  name: "darkline",
} as const;

/** What `darkline update` prints in place of replacing the app's copy. */
export const DARKLINE_UPDATE_REFUSED =
  "darkline: 'darkline update' is not allowed; Instrument ships Darkline and updates it with the app.";

/** What `darkline print` prints when it is told a printer. */
export const DARKLINE_PRINTER_REFUSED =
  "darkline: 'darkline print' only writes a file here (-o). To print on paper, use `instrument printers print <file>`, which shows the user the pages and lets them press Print.";
