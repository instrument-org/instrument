/**
 * Which files the app draws itself (`rendered-pictures.ts`) rather than
 * leaving to the system's thumbnailer, by name alone, so asking costs
 * nothing and loads none of the drawing's machinery. Shared with the
 * renderer, which asks for a picture of exactly these and of what the system
 * draws.
 */

import {
  nameOnDisk,
  MARKDOWN_EXTENSIONS as MARKDOWN,
} from "@instrument-org/shared";

import { getFileType } from "./get-file-type";

export type RenderedKind =
  | "code"
  | "markdown"
  | "page"
  | "picture"
  | "table"
  | "text"
  | "workbook";

const PAGE_EXTENSIONS = new Set(["htm", "html"]);
/**
 * Pictures the system's thumbnailer draws wrong: Quick Look reads an SVG's
 * size in points as pixels, cutting the drawing short, and sets a wide one at
 * the top of a white square.
 */
const PICTURE_EXTENSIONS = new Set(["svg"]);
const MARKDOWN_EXTENSIONS = new Set(MARKDOWN);
/** Data a line to a record, set as code. */
const LINES_EXTENSIONS = new Set(["jsonl", "ndjson"]);

/** Delimited data, set as the viewer's table. */
const TABLE_EXTENSIONS = new Set(["csv", "tsv"]);
/**
 * Spreadsheets whose cells are read from the package (`workbook-head.ts`) and
 * set as a table: Quick Look sets a sheet in Times, scaled to its height and
 * cut mid-column, and Windows has a picture only where Office saved one.
 */
const WORKBOOK_EXTENSIONS = new Set(["xlsm", "xlsx"]);
/** Plain text, set as the viewer reads it: in the reading typeface, never highlighted. */
const TEXT_EXTENSIONS = new Set(["log", "txt"]);

/** Files that are mostly keys and tokens, whose words belong in no picture: `.env`, `.env.local`, `prod.env`. */
const SECRETS =
  /^(?:\.env(?:\..+)?|.+\.env|\.envrc|\.npmrc|\.yarnrc(?:\.yml)?)$/i;

/** A file's extension, lowercased; empty for none. */
export function extensionOf(hostPath: string) {
  const name = nameOnDisk(hostPath);
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
}

/** How a file is drawn by the app, or nothing when it is the system's to draw. */
export function renderedKindOf(hostPath: string): RenderedKind | undefined {
  if (SECRETS.test(nameOnDisk(hostPath))) {
    return;
  }
  const extension = extensionOf(hostPath);
  if (PAGE_EXTENSIONS.has(extension)) {
    return "page";
  }
  if (PICTURE_EXTENSIONS.has(extension)) {
    return "picture";
  }
  if (MARKDOWN_EXTENSIONS.has(extension)) {
    return "markdown";
  }
  if (TABLE_EXTENSIONS.has(extension)) {
    return "table";
  }
  if (TEXT_EXTENSIONS.has(extension)) {
    return "text";
  }
  if (WORKBOOK_EXTENSIONS.has(extension)) {
    return "workbook";
  }
  // Code is set as a sheet: highlighted where there is a language for it,
  // plain where not.
  return LINES_EXTENSIONS.has(extension) ||
    getFileType({ filename: nameOnDisk(hostPath) }) === "code"
    ? "code"
    : undefined;
}
