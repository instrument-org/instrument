import { displayLocale } from "@/client/lib/display-locale";

import type { FileSystemEntry, FileSystemGroupKey } from "./file-system-types";
import { fileExtension } from "./file-system-paths";
import { mimeTypeForFile } from "./file-system-kinds";

export const GROUP_OPTIONS: Array<{ key: FileSystemGroupKey; label: string }> =
  [
    { key: "kind", label: "Kind" },
    { key: "updatedAt", label: "Date modified" },
    { key: "createdAt", label: "Date created" },
    { key: "size", label: "Size" },
  ];
/** One group: its heading, and where it stands among the folder's groups. */
type EntryGroup = { label: string; rank: number };
export type Grouping = (entry: FileSystemEntry) => EntryGroup;
// The Finder's kinds, in the order it lists them, which is no alphabet's.
const KIND_GROUPS = [
  "Folders",
  "Applications",
  "Documents",
  "Images",
  "PDF Documents",
  "Music",
  "Movies",
  "Fonts",
  "Presentations",
  "Spreadsheets",
  "Developer",
  "Other",
] as const;
type KindGroup = (typeof KIND_GROUPS)[number];
// Where the type alone does not say which kind the Finder puts a file in:
// source is Developer, styles and plain words are Documents, JSON is Other.
const KIND_GROUP_EXTENSIONS = new Map<string, KindGroup>([
  ...[
    "c",
    "cc",
    "cjs",
    "cpp",
    "cs",
    "cts",
    "cxx",
    "go",
    "h",
    "hh",
    "hpp",
    "htm",
    "html",
    "java",
    "js",
    "jsx",
    "kt",
    "kts",
    "lua",
    "m",
    "mjs",
    "mm",
    "mts",
    "php",
    "pl",
    "pm",
    "py",
    "pyw",
    "r",
    "rb",
    "rs",
    "scala",
    "sh",
    "bash",
    "fish",
    "svelte",
    "swift",
    "ts",
    "tsx",
    "vue",
    "xhtml",
    "zsh",
  ].map((extension): [string, KindGroup] => [extension, "Developer"]),
  ...[
    "css",
    "csv",
    "doc",
    "docx",
    "epub",
    "ics",
    "log",
    "markdown",
    "md",
    "odt",
    "pages",
    "rtf",
    "rtfd",
    "tex",
    "tsv",
    "txt",
  ].map((extension): [string, KindGroup] => [extension, "Documents"]),
  ...["key", "odp", "ppt", "pptx"].map((extension): [string, KindGroup] => [
    extension,
    "Presentations",
  ]),
  ...["numbers", "ods", "xls", "xlsx"].map((extension): [string, KindGroup] => [
    extension,
    "Spreadsheets",
  ]),
  ...["otf", "ttc", "ttf", "woff", "woff2"].map(
    (extension): [string, KindGroup] => [extension, "Fonts"],
  ),
]);
function kindGroupOf(entry: FileSystemEntry): KindGroup {
  if (
    entry.name.endsWith(".app") ||
    (entry.kind === "file" && entry.typeName === "Application")
  ) {
    return "Applications";
  }
  if (entry.kind === "folder") return "Folders";
  const mime = mimeTypeForFile(entry);
  if (mime === "application/pdf") return "PDF Documents";
  const byExtension = KIND_GROUP_EXTENSIONS.get(fileExtension(entry.name));
  if (byExtension) return byExtension;
  if (mime.startsWith("image/")) return "Images";
  if (mime.startsWith("audio/")) return "Music";
  if (mime.startsWith("video/")) return "Movies";
  if (mime.startsWith("font/")) return "Fonts";
  if (mime.startsWith("text/")) return "Documents";
  return "Other";
}
const MONTH_FORMAT = new Intl.DateTimeFormat(displayLocale, { month: "long" });
const DAY_MS = 24 * 60 * 60 * 1000;
// The Finder's ladder for a date, by calendar day: today, yesterday, the
// seven days and the thirty before those, each month left of this year, and
// then whole years, with no date (or one still to come) last.
function dateGroupOf(value: string | undefined, now: Date): EntryGroup {
  const time = value ? Date.parse(value) : Number.NaN;
  const noDate = { label: "No Date", rank: Number.POSITIVE_INFINITY };
  if (Number.isNaN(time)) return noDate;
  const date = new Date(time);
  const dayOf = (day: Date) =>
    new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const daysAgo = Math.round((dayOf(now) - dayOf(date)) / DAY_MS);
  if (daysAgo < 0) return noDate;
  if (daysAgo === 0) return { label: "Today", rank: 0 };
  if (daysAgo === 1) return { label: "Yesterday", rank: 1 };
  if (daysAgo <= 8) return { label: "Previous 7 Days", rank: 2 };
  if (daysAgo <= 38) return { label: "Previous 30 Days", rank: 3 };
  if (date.getFullYear() === now.getFullYear()) {
    return { label: MONTH_FORMAT.format(date), rank: 15 - date.getMonth() };
  }
  return {
    label: `${date.getFullYear()}`,
    rank: 100 + now.getFullYear() - date.getFullYear(),
  };
}
const SIZE_UNITS = ["bytes", "KB", "MB", "GB", "TB", "PB"];
// The Finder's sizes, a power of ten apart and largest first, folders last.
function sizeGroupOf(entry: FileSystemEntry): EntryGroup {
  if (entry.kind === "folder") {
    return { label: "--", rank: Number.POSITIVE_INFINITY };
  }
  const bytes = entry.size ?? 0;
  if (bytes < 100) return { label: "Under 100 bytes", rank: 100 };
  let power = 2;
  while (bytes >= 10 ** (power + 1)) power += 1;
  const step = (at: number) =>
    `${10 ** (at % 3)} ${SIZE_UNITS[Math.floor(at / 3)] ?? "PB"}`;
  return { label: `From ${step(power)} to ${step(power + 1)}`, rank: -power };
}
export function groupingFor(group: FileSystemGroupKey): Grouping {
  const now = new Date();
  switch (group) {
    case "createdAt": {
      return (entry) => dateGroupOf(entry.createdAt, now);
    }
    case "kind": {
      return (entry) => {
        const label = kindGroupOf(entry);
        return { label, rank: KIND_GROUPS.indexOf(label) };
      };
    }
    case "size": {
      return sizeGroupOf;
    }
    case "updatedAt": {
      return (entry) => dateGroupOf(entry.updatedAt, now);
    }
  }
}
