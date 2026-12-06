import type { FileEntry, FileSystemEntry } from "./file-system-types";
import { fileExtension } from "./file-system-paths";

export const FILE_KIND_LABELS: Record<string, string> = {
  css: "CSS Stylesheet",
  csv: "CSV Document",
  doc: "Word Document",
  docx: "Word Document",
  gif: "GIF Image",
  go: "Go Source",
  htm: "HTML Document",
  html: "HTML Document",
  jpeg: "JPEG Image",
  jpg: "JPEG Image",
  js: "JavaScript Source",
  json: "JSON Document",
  jsx: "JavaScript Source",
  md: "Markdown Document",
  mdx: "MDX Document",
  pdf: "PDF Document",
  png: "PNG Image",
  ppt: "PowerPoint Presentation",
  pptx: "PowerPoint Presentation",
  py: "Python Script",
  rs: "Rust Source",
  sh: "Shell Script",
  sql: "SQL Script",
  svg: "SVG Image",
  ts: "TypeScript Source",
  tsv: "TSV Document",
  tsx: "TypeScript Source",
  txt: "Plain Text",
  webp: "WebP Image",
  xls: "Excel Workbook",
  xlsx: "Excel Workbook",
  yaml: "YAML Document",
  yml: "YAML Document",
  zip: "ZIP Archive",
};
// Folders sort under the "Folder" kind alphabetically among the file kinds,
// like Finder's Kind sort.
export function entryKindLabel(entry: FileSystemEntry) {
  return entry.kind === "folder" ? "Folder" : fileKindLabel(entry);
}
export const FOLDER_KIND = "Folder";
/**
 * The kinds search always offers, as the Finder's Kind menu does, by the
 * extensions each covers: what the folder on screen has is no guide to what
 * is under it. A kind the Kind column also names a file by ("Image" for an
 * image type it has no name for) covers those files too.
 */
export const COMMON_KINDS: ReadonlyArray<{
  extensions: readonly string[];
  kind: string;
  /** A file of the kind, for its icon. */
  sample: string;
}> = [
  {
    extensions: ["doc", "docx", "md", "odt", "pages", "pdf", "rtf", "txt"],
    kind: "Document",
    sample: "a.txt",
  },
  { extensions: ["pdf"], kind: "PDF Document", sample: "a.pdf" },
  {
    extensions: [
      "bmp",
      "gif",
      "heic",
      "jpeg",
      "jpg",
      "png",
      "svg",
      "tif",
      "tiff",
      "webp",
    ],
    kind: "Image",
    sample: "a.png",
  },
  {
    extensions: ["avi", "m4v", "mkv", "mov", "mp4", "webm"],
    kind: "Video",
    sample: "a.mp4",
  },
  {
    extensions: ["aac", "aif", "aiff", "flac", "m4a", "mp3", "ogg", "wav"],
    kind: "Audio",
    sample: "a.mp3",
  },
  {
    extensions: ["key", "odp", "ppt", "pptx"],
    kind: "Presentation",
    sample: "a.pptx",
  },
  {
    extensions: ["csv", "numbers", "ods", "tsv", "xls", "xlsx"],
    kind: "Spreadsheet",
    sample: "a.xlsx",
  },
  {
    extensions: ["7z", "gz", "rar", "tar", "tgz", "zip"],
    kind: "Archive",
    sample: "a.zip",
  },
];
export const COMMON_KIND_EXTENSIONS = new Map(
  COMMON_KINDS.map(({ extensions, kind }) => [kind, new Set(extensions)]),
);
/** Whether `entry` is of `kind`, as search narrows by it. */
export function isOfKind(entry: FileSystemEntry, kind: string) {
  if (kindOf(entry) === kind) return true;
  return (
    entry.kind === "file" &&
    COMMON_KIND_EXTENSIONS.get(kind)?.has(fileExtension(entry.name)) === true
  );
}
/** A kind as a token says it, where the field is short: "HTML" for "HTML Document". */
export function shortKind(kind: string) {
  return kind.replace(/ (?:Document|Source)$/, "");
}
/** Plurals of the last word of an English kind, lowercase, where adding an s won't do. */
const KIND_PLURALS: Record<string, string> = {
  alias: "aliases",
  audio: "audio files",
  library: "libraries",
  source: "files",
  text: "text files",
};
/** Last words of English kinds that take an s. */
const KIND_NOUNS: ReadonlySet<string> = new Set([
  "application",
  "archive",
  "bundle",
  "database",
  "document",
  "executable",
  "extension",
  "file",
  "folder",
  "font",
  "image",
  "link",
  "movie",
  "package",
  "presentation",
  "script",
  "spreadsheet",
  "stylesheet",
  "video",
  "workbook",
]);
/**
 * A kind as a list of things of it says it: "Folders", "PNG Images", "Plain
 * Text Files". A kind in another language, as the system can name it, is
 * left as it is.
 */
export function pluralKind(kind: string) {
  const at = kind.lastIndexOf(" ") + 1;
  const last = kind.slice(at);
  const lower = last.toLowerCase();
  const plural =
    KIND_PLURALS[lower] ?? (KIND_NOUNS.has(lower) ? `${lower}s` : undefined);
  if (plural === undefined) return kind;
  // In the case the kind gave its last word: "PNG image" stays lowercase.
  const cased =
    last[0] === last[0]?.toUpperCase()
      ? plural.replace(/\b\w/g, (letter) => letter.toUpperCase())
      : plural;
  return `${kind.slice(0, at)}${cased}`;
}
/** A file's kind as the Kind column names it, for what shows it outside the browser. */
export const itemKindLabel = fileKindLabel;
/** A row's kind as the Kind column names it, which search narrows by. */
export function kindOf(entry: FileSystemEntry) {
  return entry.kind === "folder" ? FOLDER_KIND : fileKindLabel(entry);
}
// A file's kind in words, never its MIME type: by the system's name for it,
// then its extension, then its type, which names a file with no extension
// (`2024`, read as text) the way a file of that type with one is named.
export function fileKindLabel(
  file: Pick<FileEntry, "contentType" | "name" | "typeName">,
) {
  if (file.typeName) return file.typeName;
  const byExtension = FILE_KIND_LABELS[fileExtension(file.name)];
  if (byExtension) return byExtension;
  const type = file.contentType ?? "";
  const byType = KIND_LABELS_BY_MIME_TYPE.get(type);
  if (byType) return byType;
  if (type.startsWith("image/")) return "Image";
  if (type.startsWith("audio/")) return "Audio";
  if (type.startsWith("video/")) return "Video";
  if (type.startsWith("text/")) return "Text Document";
  return "Document";
}
// MIME types inferred from the extension when a file carries no
// `contentType`, so the file-type filter can classify every manifest entry.
const EXTENSION_MIME_TYPES: Record<string, string> = {
  css: "text/css",
  csv: "text/csv",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  gif: "image/gif",
  go: "text/x-go",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  js: "text/javascript",
  json: "application/json",
  jsx: "text/jsx",
  md: "text/markdown",
  mdx: "text/mdx",
  pdf: "application/pdf",
  png: "image/png",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  py: "text/x-python",
  rs: "text/x-rust",
  sh: "application/x-sh",
  sql: "application/sql",
  svg: "image/svg+xml",
  ts: "text/x-typescript",
  tsv: "text/tab-separated-values",
  tsx: "text/x-typescript",
  txt: "text/plain",
  webp: "image/webp",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  yaml: "text/yaml",
  yml: "text/yaml",
  zip: "application/zip",
};
const KIND_LABELS_BY_MIME_TYPE = new Map(
  Object.entries(EXTENSION_MIME_TYPES).flatMap(
    ([extension, mime]): [string, string][] => {
      const label = FILE_KIND_LABELS[extension];
      return label ? [[mime, label]] : [];
    },
  ),
);
const FALLBACK_MIME_TYPE = "application/octet-stream";
export function mimeTypeForFile(file: { contentType?: string; name: string }) {
  return (
    file.contentType ??
    EXTENSION_MIME_TYPES[fileExtension(file.name)] ??
    FALLBACK_MIME_TYPE
  );
}
