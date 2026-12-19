/**
 * The `darkline` command's description in the bash tool, and the line it
 * prints when the program could not be had.
 */
export const DARKLINE_COMMAND = {
  description:
    "PDFs through Darkline (about 20 MB, downloaded on first use): read, export to Markdown with tables, search, OCR, fill forms, redact, merge, split, edit text, render pages. The tool for any PDF that already exists, ahead of Python PDF libraries. `darkline --help` lists every command.",
  name: "darkline",
} as const;

/** Why nothing ran: Darkline could not be had. */
export function darklineUnavailable(reason: string): string {
  return `darkline: Darkline could not be downloaded (${reason}). Nothing ran; use the pdf skill's Python libraries instead.`;
}
