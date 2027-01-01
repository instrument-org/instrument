/**
 * The `office` command's description in the bash tool, its usage, and the
 * lines it prints for the agent to act on.
 */
export const OFFICE_COMMAND = {
  description:
    "Word, PowerPoint and Excel files through LibreOffice (about 120 MB, downloaded on first use): `office render <file>` writes a PDF and a PNG per page to read, `office recalc <file.xlsx>` works out every formula, writes the results into the file with the rest left as it was, and lists errors, `office convert <file> --to <ext>` converts. `soffice` runs too.",
  name: "office",
} as const;

export const SOFFICE_COMMAND = {
  description:
    "LibreOffice's own command line, headless, with a fresh profile per call.",
  name: "soffice",
} as const;

export const OFFICE_USAGE = `Usage:
  office render <file>... [--pages <n|n-m|none>] [--out <dir>]
      PDF beside the file, and page-N.png in the work folder (at most 30 pages); both in --out if given.
      .docx .doc .odt .rtf .pptx .ppt .odp .xlsx .xls .ods
  office recalc <file.xlsx>... [--check]
      Computes every formula, writes the values into the file and nothing else, and lists
      each saved value that was out of date; --check only reports.
  office convert <file>... --to <ext> [--out <dir>]
      Into the current folder unless --out. csv writes one file per sheet.
A render shows what LibreOffice draws, which is close to but not exactly what Word, PowerPoint or Excel draw.
`;

/** Why nothing ran: LibreOffice could not be had. */
export function officeUnavailable(reason: string): string {
  return `office: LibreOffice could not be downloaded (${reason}). Nothing was rendered, converted or recalculated. The browser preview still shows Word and PowerPoint files.`;
}

/** The note after a recalc that found functions LibreOffice does not compute. */
export function unsupportedFunctionsNote(
  cells: number,
  functions: readonly string[],
): string {
  return `! ${cells} ${cells === 1 ? "cell uses" : "cells use"} functions LibreOffice does not compute${functions.length > 0 ? ` (${functions.join(", ")})` : ""}; Excel computes them when the file opens. Their cached values are left empty.`;
}

/** The note after a CSV is converted, for columns of digits that are not numbers in the result. */
export function textColumnsNote(columns: readonly string[]): string {
  return `  stored as text, so no digits are lost: ${columns.join(", ")}`;
}

export const PAGES_NOTE = "  read the pages with the file tool to see them";
