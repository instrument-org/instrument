import {
  CODE_EXTENSION_MIME_TYPES,
  MARKDOWN_EXTENSIONS,
} from "@instrument-org/shared";

import { isTextMimeType } from "./is-text-mime-type";

export type FileType =
  | "archive"
  | "audio"
  | "code"
  | "csv"
  | "docx"
  | "excalidraw"
  | "html"
  | "image"
  | "iwork"
  | "jsonl"
  | "markdown"
  | "notebook"
  | "parquet"
  | "pdf"
  | "photoshop"
  | "pptx"
  | "sqlite"
  | "text"
  | "unknown"
  | "video"
  | "xlsx";

export function fileKindLabel(fileType: FileType): string {
  switch (fileType) {
    case "archive": {
      return "ZIP archive";
    }
    case "audio": {
      return "Audio";
    }
    case "code": {
      return "Code";
    }
    case "csv": {
      return "CSV data";
    }
    case "docx": {
      return "Word document";
    }
    case "excalidraw": {
      return "Excalidraw drawing";
    }
    case "html": {
      return "HTML";
    }
    case "image": {
      return "Image";
    }
    case "iwork": {
      return "iWork document";
    }
    case "jsonl": {
      return "JSON data";
    }
    case "markdown": {
      return "Markdown";
    }
    case "notebook": {
      return "Jupyter notebook";
    }
    case "parquet": {
      return "Parquet data";
    }
    case "pdf": {
      return "PDF";
    }
    case "photoshop": {
      return "Photoshop document";
    }
    case "pptx": {
      return "PowerPoint presentation";
    }
    case "sqlite": {
      return "Database";
    }
    case "text": {
      return "Text file";
    }
    case "video": {
      return "Video";
    }
    case "xlsx": {
      return "Excel spreadsheet";
    }
    case "unknown":
    default: {
      return "File";
    }
  }
}

const EXTENSION_KIND_LABELS: Record<string, string> = {
  "7z": "7Z archive",
  ai: "Illustrator artwork",
  ass: "Subtitle file",
  avro: "Avro data",
  bib: "Bibliography",
  bz2: "Bzip2 archive",
  csv: "CSV data",
  db: "Database",
  doc: "Word document",
  docm: "Word document",
  docx: "Word document",
  dot: "Word template",
  dotm: "Word template",
  dotx: "Word template",
  eml: "Email message",
  excalidraw: "Excalidraw drawing",
  epub: "E-book",
  fodg: "OpenDocument drawing",
  fodp: "OpenDocument presentation",
  fodt: "OpenDocument text",
  geojson: "GeoJSON data",
  gml: "XML data",
  gz: "Gzip archive",
  ics: "Calendar file",
  ipynb: "Jupyter notebook",
  json: "JSON data",
  jsonc: "JSON data",
  jsonl: "JSON data",
  key: "Keynote presentation",
  kml: "XML data",
  latex: "LaTeX document",
  log: "Log file",
  mhtml: "Web archive",
  mobi: "E-book",
  msg: "Outlook message",
  ndjson: "JSON data",
  numbers: "Numbers spreadsheet",
  odf: "OpenDocument formula",
  odg: "OpenDocument drawing",
  odp: "OpenDocument presentation",
  ods: "OpenDocument spreadsheet",
  odt: "OpenDocument text",
  odw: "OpenDocument text",
  otg: "OpenDocument drawing",
  otp: "OpenDocument presentation",
  ott: "OpenDocument text",
  pages: "Pages document",
  parquet: "Parquet data",
  pot: "PowerPoint template",
  potm: "PowerPoint template",
  potx: "PowerPoint template",
  pps: "PowerPoint slideshow",
  ppsm: "PowerPoint slideshow",
  ppsx: "PowerPoint slideshow",
  ppt: "PowerPoint presentation",
  pptm: "PowerPoint presentation",
  pptx: "PowerPoint presentation",
  rar: "RAR archive",
  ris: "Citation data",
  rss: "XML data",
  rtf: "Rich text document",
  sql: "SQL file",
  sqlite: "Database",
  sqlite3: "Database",
  srt: "Subtitle file",
  ssa: "Subtitle file",
  tar: "Tar archive",
  tex: "LaTeX document",
  tgz: "Tar archive",
  tsv: "TSV data",
  vcf: "Contact file",
  vtt: "Subtitle file",
  xhtml: "HTML",
  xls: "Excel spreadsheet",
  xlsb: "Excel spreadsheet",
  xlsm: "Excel spreadsheet",
  xlsx: "Excel spreadsheet",
  xlt: "Excel template",
  xltm: "Excel template",
  xltx: "Excel template",
  xml: "XML data",
  xz: "XZ archive",
  zip: "ZIP archive",
  zst: "Zstandard archive",
};

const MIME_KIND_LABELS: Record<string, string> = {
  "application/epub+zip": "E-book",
  "application/geo+json": "GeoJSON data",
  "application/gml+xml": "XML data",
  "application/json": "JSON data",
  "application/ld+json": "JSON data",
  "application/rss+xml": "XML data",
  "application/vnd.apache.parquet": "Parquet data",
  "application/vnd.google-earth.kml+xml": "XML data",
  "application/vnd.ms-outlook": "Outlook message",
  "application/vnd.sqlite3": "Database",
  "application/x-ipynb+json": "Jupyter notebook",
  "application/x-sqlite3": "Database",
  "application/x-subrip": "Subtitle file",
  "application/xml": "XML data",
  "message/rfc822": "Email message",
  "text/calendar": "Calendar file",
  "text/csv": "CSV data",
  "text/tab-separated-values": "TSV data",
  "text/vcard": "Contact file",
  "text/x-vcard": "Contact file",
};

const CONFIG_EXTENSIONS = new Set([
  "cfg",
  "conf",
  "env",
  "ini",
  "properties",
  "toml",
  "yaml",
  "yml",
]);

export function getFileKindLabel({
  filename,
  mimeType,
}: {
  filename: string;
  mimeType?: string;
}): string {
  const extensionStart = filename.lastIndexOf(".");
  const extension =
    extensionStart === -1
      ? undefined
      : filename.slice(extensionStart + 1).toLowerCase();

  if (extension) {
    const extensionLabel = EXTENSION_KIND_LABELS[extension];
    if (extensionLabel) {
      return extensionLabel;
    }

    if (CONFIG_EXTENSIONS.has(extension)) {
      return "Configuration file";
    }
  }

  if (mimeType) {
    const mimeLabel = MIME_KIND_LABELS[mimeType];
    if (mimeLabel) {
      return mimeLabel;
    }
  }

  return fileKindLabel(getFileType({ filename, mimeType }));
}

/**
 * The code files known by their whole name (a build file, a dotfile or a lock
 * file), each with the language `syntax-highlight.ts` colors it by. `text` is
 * code with no grammar here.
 */
export const CODE_FILE_LANGUAGES: Record<string, string> = {
  ".babelrc": "json",
  ".bash_aliases": "shell",
  ".bash_logout": "shell",
  ".bash_profile": "shell",
  ".bashrc": "shell",
  ".browserslistrc": "shell",
  ".clang-format": "yaml",
  ".clang-tidy": "yaml",
  ".clangd": "yaml",
  ".condarc": "yaml",
  ".coveragerc": "properties",
  ".cshrc": "shell",
  ".dockerignore": "shell",
  ".editorconfig": "properties",
  ".emacs": "common lisp",
  ".env": "properties",
  ".envrc": "shell",
  ".eslintignore": "shell",
  ".eslintrc": "json",
  ".flake8": "properties",
  ".flaskenv": "properties",
  ".gemrc": "yaml",
  ".gitattributes": "shell",
  ".gitconfig": "properties",
  ".gitignore": "shell",
  ".gitmodules": "properties",
  ".helmignore": "shell",
  ".htaccess": "apache",
  ".ignore": "shell",
  ".inputrc": "properties",
  ".irbrc": "ruby",
  ".jshintrc": "json",
  ".justfile": "just",
  ".kshrc": "shell",
  ".luacheckrc": "lua",
  ".npmignore": "shell",
  ".npmrc": "properties",
  ".nvmrc": "text",
  ".nycrc": "json",
  ".prettierignore": "shell",
  ".prettierrc": "json",
  ".profile": "shell",
  ".pryrc": "ruby",
  ".pylintrc": "properties",
  ".python-version": "text",
  ".rprofile": "r",
  ".ruby-version": "text",
  ".stylelintrc": "json",
  ".swcrc": "json",
  ".tmux.conf": "shell",
  ".tool-versions": "text",
  ".vercelignore": "shell",
  ".vimrc": "text",
  ".xinitrc": "shell",
  ".yamllint": "yaml",
  ".yarnrc": "yaml",
  ".zlogin": "shell",
  ".zlogout": "shell",
  ".zprofile": "shell",
  ".zshenv": "shell",
  ".zshrc": "shell",
  "apache2.conf": "apache",
  "app.config": "xml",
  appfile: "ruby",
  berksfile: "ruby",
  brewfile: "ruby",
  "bun.lock": "json",
  caddyfile: "caddyfile",
  capfile: "ruby",
  "cargo.lock": "toml",
  "cmakelists.txt": "cmake",
  codeowners: "shell",
  "composer.lock": "json",
  containerfile: "dockerfile",
  cpanfile: "perl",
  dangerfile: "ruby",
  "deno.lock": "json",
  dockerfile: "dockerfile",
  dune: "scheme",
  "dune-project": "scheme",
  fastfile: "ruby",
  "flake.lock": "json",
  gemfile: "ruby",
  "gemfile.lock": "text",
  gnumakefile: "makefile",
  "go.mod": "go",
  "go.work": "go",
  gradlew: "shell",
  guardfile: "ruby",
  "httpd.conf": "apache",
  jenkinsfile: "groovy",
  justfile: "just",
  makefile: "makefile",
  "meson.build": "python",
  "mix.lock": "elixir",
  mvnw: "shell",
  "nuget.config": "xml",
  "packages.config": "xml",
  "pdm.lock": "toml",
  pipfile: "toml",
  "pipfile.lock": "json",
  "pixi.lock": "yaml",
  podfile: "ruby",
  "podfile.lock": "yaml",
  "poetry.lock": "toml",
  procfile: "text",
  "pubspec.lock": "yaml",
  rakefile: "ruby",
  sconscript: "python",
  sconstruct: "python",
  snakefile: "snakemake",
  tiltfile: "starlark",
  "tmux.conf": "shell",
  "uv.lock": "toml",
  vagrantfile: "ruby",
  "web.config": "xml",
  workspace: "starlark",
  wscript: "python",
  "yarn.lock": "yaml",
};

// Files whose whole name is the type, because there is no extension to read one
// from: a leading-dot config file, or one of the build files a project keeps at
// its root. Both are text, and both reached the fallback card before this --
// which in a folder listing is most of what sits beside the code.
//
// A named list rather than a rule. "Every dotfile is text" is the rule the
// workspace server uses, and it is wrong often enough to matter: `.DS_Store` is
// a binary, and so is whatever the next tool writes beside it. A name earns its
// way on here by being a file someone opens to read.
//
// Prose is `text` and everything else is `code`, which is the difference between
// the reading typeface at a measure and monospace at full width. A license or a
// changelog is read; a Makefile's tabs and columns are load-bearing.
export const NAMED_FILE_TYPES: Record<string, FileType> = {
  ...Object.fromEntries(
    Object.keys(CODE_FILE_LANGUAGES).map((name) => [name, "code" as const]),
  ),
  authors: "text",
  changelog: "text",
  contributing: "text",
  contributors: "text",
  copying: "text",
  license: "text",
  notice: "text",
  readme: "text",
  todo: "text",
};

/** What is added to a file's name to mark a copy of it, such as `config.yml.example`. */
const COPY_SUFFIX = /(?<=.)\.(?:bak|dist|example|in|orig|sample|template)$/i;

/** A build file or a `.env` for one place or use: `Dockerfile.dev`, `.env.local`. */
const VARIANT = /^(\.env|(?:container|docker|jenkins|make)file)\../i;

/**
 * The name that says what a file is, which both its type and its colors are
 * read from: without what marks it a copy or a variant of another.
 */
export function nameOfKind(filename: string): string {
  const original = filename.replace(COPY_SUFFIX, "");
  const variantOf = VARIANT.exec(original)?.[1];
  // `Dockerfile.md` is what its extension says.
  return variantOf && typeByName({ filename: original }) === "unknown"
    ? variantOf
    : original;
}

// Extensions each document viewer can actually parse, checked before the
// text/code fallbacks so `.csv` does not land in the syntax highlighter.
//
// The legacy binary formats are deliberate: `@extend-ai/react-pptx` decodes
// `.ppt` compound documents, `@extend-ai/react-docx` reads `.doc`, and
// `@extend-ai/react-xlsx` falls back to a reduced path for `.xls` when it
// detects OLE magic bytes. They render less than their OOXML equivalents but
// more than the "preview unavailable" card, and a hard parse failure still
// degrades to it. So do the templates and slideshows, which are the same
// containers under another extension, and OpenDocument text, presentations
// and drawings, which the Word and PowerPoint engines read view-only.
export const DOCUMENT_EXTENSIONS: Record<string, FileType> = {
  // Illustrator's PDF-compatible saves contain artwork the PDF engine can
  // render directly. Older PostScript files still reach the fallback card
  // when the engine rejects them; their extension alone cannot distinguish it.
  ai: "pdf",
  csv: "csv",
  // A database has no registered mime type of its own, so the extension is the
  // only thing that identifies one. `.db` is the loosest of the three and does
  // get used for unrelated formats; those still reach the fallback card,
  // because opening one fails on the header rather than rendering nonsense.
  db: "sqlite",
  doc: "docx",
  docm: "docx",
  docx: "docx",
  dot: "docx",
  dotm: "docx",
  dotx: "docx",
  // JSON underneath, drawn on a live canvas rather than shown as its text.
  excalidraw: "excalidraw",
  fodg: "pptx",
  fodp: "pptx",
  fodt: "docx",
  ipynb: "notebook",
  jsonl: "jsonl",
  // The iWork formats are zip containers around Apple's own IWA payload, which
  // has no reader outside Apple's apps; what the viewer shows is the preview
  // image inside. They take precedence over the archive entry below on purpose,
  // since a member listing of one of these is the least useful way to read it.
  key: "iwork",
  ndjson: "jsonl",
  numbers: "iwork",
  odg: "pptx",
  odp: "pptx",
  odt: "docx",
  otg: "pptx",
  otp: "pptx",
  ott: "docx",
  pages: "iwork",
  parquet: "parquet",
  // PDF was detected by mime type alone, which left a `.pdf` arriving without
  // one falling through to the fallback card.
  pdf: "pdf",
  pot: "pptx",
  potm: "pptx",
  potx: "pptx",
  pps: "pptx",
  ppsm: "pptx",
  ppsx: "pptx",
  ppt: "pptx",
  pptm: "pptx",
  pptx: "pptx",
  // Shown through the system's saved composite preview, not an <img> of the
  // PSD bytes: browsers cannot decode Photoshop documents themselves.
  psd: "photoshop",
  sqlite: "sqlite",
  sqlite3: "sqlite",
  tsv: "csv",
  xls: "xlsx",
  xlsb: "xlsx",
  xlsm: "xlsx",
  xlsx: "xlsx",
  xlt: "xlsx",
  xltm: "xlsx",
  xltx: "xlsx",
  // Only zip. The other archive formats in the kind-label table (7z, rar, tar
  // and the compressed tarballs) are different containers that this reader
  // cannot open, and they keep their labeled download card.
  zip: "archive",
};

// The media a browser can decode, by extension, so a card drawn from a path
// alone still knows to reach for a thumbnail.
//
// `ts` and `mts` are absent: see `CODE_OR_VIDEO_EXTENSIONS`.
export const MEDIA_EXTENSIONS: Record<string, FileType> = {
  aac: "audio",
  avif: "image",
  bmp: "image",
  flac: "audio",
  gif: "image",
  heic: "image",
  heif: "image",
  ico: "image",
  jpeg: "image",
  jpg: "image",
  m4a: "audio",
  m4v: "video",
  mov: "video",
  mp3: "audio",
  mp4: "video",
  oga: "audio",
  ogg: "audio",
  ogv: "video",
  opus: "audio",
  png: "image",
  svg: "image",
  tif: "image",
  tiff: "image",
  wav: "audio",
  webm: "video",
  webp: "image",
};

/**
 * Audio and video whose decoding depends on the codec inside or that Chromium
 * may not read at all (AVI, WMV, AIFF), still sent to the player: playback
 * fails into the fallback card, which beats never trying a file that would
 * have played. Kept out of `MEDIA_EXTENSIONS`, so the system's Open With
 * offers Instrument only for what it reliably plays.
 */
export const TRIED_MEDIA_EXTENSIONS: Record<string, FileType> = {
  "3g2": "video",
  "3gp": "video",
  aif: "audio",
  aifc: "audio",
  aiff: "audio",
  amr: "audio",
  avi: "video",
  caf: "audio",
  flv: "video",
  m2ts: "video",
  m4b: "audio",
  m4r: "audio",
  mka: "audio",
  mkv: "video",
  mpeg: "video",
  mpg: "video",
  qt: "video",
  weba: "audio",
  wma: "audio",
  wmv: "video",
};

/**
 * Extensions that name both a video (an MPEG transport stream) and a source
 * file (TypeScript). By name they are code, which is what they almost always
 * are here; a viewer with the file at hand reads its first bytes, and one that
 * is not text is a video.
 */
export const CODE_OR_VIDEO_EXTENSIONS: ReadonlySet<string> = new Set([
  "mts",
  "ts",
]);

export function getFileType(file: {
  filename: string;
  mimeType?: string;
}): FileType {
  const type = typeByName(file);
  if (type !== "unknown") {
    return type;
  }
  // A copy or a variant of a file shown as text is shown as its text, never
  // as the page or the document the original draws.
  const original = typeByName({ filename: nameOfKind(file.filename) });
  if (original === "text") {
    return "text";
  }
  return original === "code" || original === "html" || original === "markdown"
    ? "code"
    : "unknown";
}

function typeByName({
  filename,
  mimeType,
}: {
  filename: string;
  mimeType?: string;
}): FileType {
  const lowerFilename = filename.toLowerCase();

  // Ahead of the extension, since the name of a dotfile is read as one: the
  // extension of `.gitignore` is `gitignore`, which is nobody's extension.
  const namedType = NAMED_FILE_TYPES[lowerFilename];
  if (namedType) {
    return namedType;
  }

  const extensionStart = lowerFilename.lastIndexOf(".");
  const extension =
    extensionStart === -1 ? undefined : lowerFilename.slice(extensionStart + 1);

  const documentType = extension ? DOCUMENT_EXTENSIONS[extension] : undefined;
  if (documentType) {
    return documentType;
  }

  const mediaType = extension
    ? (MEDIA_EXTENSIONS[extension] ?? TRIED_MEDIA_EXTENSIONS[extension])
    : undefined;
  if (mediaType) {
    return mediaType;
  }

  // A file reference drawn from a path alone carries no mime type, which is
  // every reference in the transcript: nothing resolves a file over the network
  // to draw it. Source files are the ones that need this -- without a mime type
  // they reach none of the branches below and land on the fallback card.
  const effectiveMimeType =
    mimeType ?? (extension ? CODE_EXTENSION_MIME_TYPES[extension] : undefined);

  if (effectiveMimeType) {
    if (effectiveMimeType.startsWith("image/")) {
      return "image";
    }

    if (effectiveMimeType.startsWith("video/")) {
      return "video";
    }

    if (effectiveMimeType.startsWith("audio/")) {
      return "audio";
    }

    if (effectiveMimeType === "application/pdf") {
      return "pdf";
    }

    // A notebook saved without its extension still has to reach the viewer
    // rather than the JSON highlighter, and `application/x-ipynb+json` is what
    // the mime lookup answers for one.
    if (effectiveMimeType === "application/x-ipynb+json") {
      return "notebook";
    }

    if (effectiveMimeType === "text/html") {
      return "html";
    }
  }

  if (isMarkdown({ filename, mimeType: effectiveMimeType })) {
    return "markdown";
  }

  if (/\.html?$/i.test(lowerFilename)) {
    return "html";
  }

  if (isTextMimeType(effectiveMimeType)) {
    if (isReadableText({ filename, mimeType: effectiveMimeType })) {
      return "text";
    }
    return "code";
  }

  if (isReadableText({ filename, mimeType: effectiveMimeType })) {
    return "text";
  }

  return "unknown";
}

// Extensions whose default app runs the file, or goes to the address inside
// it, the moment it opens, with no window of its own to say so first; and the
// Windows ones that carry scripts, an install or registry changes behind an
// ordinary icon. A file an agent wrote carries no quarantine flag, so
// Gatekeeper never asks either.
const RUNS_WHEN_OPENED = new Set([
  "afploc",
  "app",
  "appcontent-ms",
  "appimage",
  "appinstaller",
  "application",
  "appref-ms",
  "atloc",
  "bat",
  "chm",
  "cmd",
  "com",
  "command",
  "cpl",
  "desktop",
  "diagcab",
  "exe",
  "fileloc",
  "ftploc",
  "hta",
  "inetloc",
  "jar",
  "jnlp",
  "jse",
  "library-ms",
  "lnk",
  "msc",
  "pif",
  "pyc",
  "pyw",
  "pyz",
  "pyzw",
  "reg",
  "run",
  "scf",
  "scr",
  "sct",
  "search-ms",
  "searchconnector-ms",
  "settingcontent-ms",
  "term",
  "terminal",
  "tool",
  "url",
  "vbe",
  "vbs",
  "vncloc",
  "webloc",
  "website",
  "wll",
  "workflow",
  "ws",
  "wsc",
  "wsf",
  "wsh",
  "xll",
]);

/**
 * Whether opening the file should hand it to the app the computer would use,
 * the way a double-click in the system's file manager does, rather than open
 * it in a tab here.
 *
 * Only a type Instrument has no viewer for: everything else in {@link FileType}
 * has one. A file with no extension stays here, since the system decides what
 * those are by their contents and opens an executable one by running it.
 */
export function opensInSystemApp(filename: string): boolean {
  const lower = filename.toLowerCase();
  const extensionStart = lower.lastIndexOf(".");
  if (extensionStart <= 0 || getFileType({ filename }) !== "unknown") {
    return false;
  }
  return !RUNS_WHEN_OPENED.has(lower.slice(extensionStart + 1));
}

// Text in form that the Mac draws a picture of, which its card shows: a
// document, an event or a model says more as that than as its markup.
export const PICTURED_TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  "ics",
  "obj",
  "ply",
  "rtf",
  "stl",
  "usda",
]);

/**
 * Whether a file named with an extension no viewer is listed for is shown as
 * its text when its first bytes read as text (`looksLikeText`).
 */
export function mayShowAsText(filename: string): boolean {
  const extensionStart = filename.lastIndexOf(".");
  return (
    extensionStart > 0 &&
    getFileType({ filename }) === "unknown" &&
    !PICTURED_TEXT_EXTENSIONS.has(
      filename.slice(extensionStart + 1).toLowerCase(),
    )
  );
}

/**
 * The largest file of an unknown extension shown as its text. Past it the
 * file is likelier data another app reads than something to read here.
 */
export const MAX_UNKNOWN_TEXT_BYTES = 5 * 1024 * 1024;

/** How much of a file's start {@link looksLikeText} needs to tell. */
export const TEXT_SNIFF_BYTES = 4096;

/**
 * Whether a file's first bytes read as text: UTF-8, with no NUL among them.
 * A binary format shows a NUL or a byte UTF-8 cannot hold well within its
 * first few kilobytes, and text shows neither. A character cut off where the
 * bytes end does not count against them.
 */
export function looksLikeText(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) {
    return false;
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether the file is one a surface previews by showing it rather than by
 * naming it.
 *
 * Asked of a name alone, so a path with no file behind it yet can be asked the
 * same question -- which is what lets a grid reserve the room a file is going
 * to need before the line naming it has finished arriving.
 */
export function isMediaFile(file: {
  filename: string;
  mimeType?: string;
}): boolean {
  const fileType = getFileType(file);

  // A drawing is a picture to the reader, drawn from its scene.
  return (
    fileType === "image" || fileType === "video" || fileType === "excalidraw"
  );
}

function isMarkdown({
  filename,
  mimeType,
}: {
  filename: string;
  mimeType?: string;
}): boolean {
  const extension = filename.toLowerCase().split(".").at(-1) ?? "";
  return (
    mimeType === "text/markdown" ||
    (filename.includes(".") && MARKDOWN_EXTENSIONS.includes(extension))
  );
}

/** Plain text and lightweight markup other than Markdown, read as text. */
export const PLAIN_TEXT_EXTENSIONS = [
  "adoc",
  "asciidoc",
  "creole",
  "log",
  "mediawiki",
  "org",
  "rest",
  "rst",
  "text",
  "textile",
  "txt",
  "wiki",
] as const;

function hasPlainTextExtension(filename: string): boolean {
  const extension = filename.toLowerCase().split(".").at(-1) ?? "";
  return (
    filename.includes(".") &&
    PLAIN_TEXT_EXTENSIONS.some((plain) => plain === extension)
  );
}

function isReadableText({
  filename,
  mimeType,
}: {
  filename: string;
  mimeType?: string;
}): boolean {
  const hasNoExtension = !filename.includes(".");

  return (
    hasPlainTextExtension(filename) ||
    (hasNoExtension && mimeType === "text/plain") ||
    isMarkdown({ filename, mimeType })
  );
}
