/**
 * The `documents` command's description in the bash tool, its usage, and the
 * lines it prints for the agent to act on.
 */
export const DOCUMENTS_COMMAND = {
  description:
    "Search inside, or get the text of, many documents at once: PDF, Word, PowerPoint, Excel, OpenDocument and EPUB, which `rg` cannot look inside. `documents search 'pattern' <folder or file>...` prints each match with its page, slide or sheet; `documents text <folder or file>... --out <dir>` writes each one's text to a file for `rg` and scripts. Hundreds of files take seconds. To read one document, use `read_file`.",
  name: "documents",
} as const;

export const DOCUMENTS_USAGE = `Usage:
  documents search [options] <pattern> [<folder or file>...]
      -i  ignore case   -F  plain words, not a regex   -w  whole words
      -l  only the names of files with a match
      -C <n>  lines around each match
      -m <n>  most matches shown per file (default 5; 0 for all)
      -g <glob>  only files matching, as in rg; repeat for more
  documents text [-g <glob>] <folder or file>... [--out <dir>]
      Prints the text, or writes <dir>/<path>.txt for each file.
The pattern is a regex as in rg. With no folder, the current one is searched.
Plain text files (.txt, .md, .csv, code) are left to rg.
`;

/** After a search slow enough that a second one should not read the files again. */
export function textOnceNote(seconds: number): string {
  return `Reading them took ${seconds} seconds. To search them again, write their text once with \`documents text <folder> --out <dir>\` and use rg there.\n`;
}

/** After `rg` went through a folder with documents it could not look inside. */
export function documentsNotSearched(kinds: string, command: string): string {
  return `rg: not searched, since rg reads only plain text: ${kinds}. To look inside them: ${command}`;
}
