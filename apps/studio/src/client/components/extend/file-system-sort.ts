import type {
  FileSystemEntry,
  FileSystemSortKey,
  FileSystemSortState,
} from "./file-system-types";
import { entryKindLabel } from "./file-system-kinds";

export function compareEntryNames(
  left: {
    name: string;
  },
  right: {
    name: string;
  },
) {
  return left.name.localeCompare(right.name, undefined, {
    numeric: true,
    sensitivity: "base",
  });
}
export const SORT_OPTIONS: Array<{
  defaultDirection: "asc" | "desc";
  key: FileSystemSortKey;
  label: string;
}> = [
  { defaultDirection: "asc", key: "name", label: "Name" },
  { defaultDirection: "asc", key: "kind", label: "Kind" },
  { defaultDirection: "desc", key: "createdAt", label: "Date Created" },
  { defaultDirection: "desc", key: "updatedAt", label: "Date Modified" },
  { defaultDirection: "desc", key: "size", label: "Size" },
];
// The order a list of files someone opened (the recents) opens in, and so
// one its menu has to offer to get back to.
export const OPENED_SORT_OPTION = {
  defaultDirection: "desc",
  key: "openedAt",
  label: "Date Last Opened",
} as const;
export const DEFAULT_SORT: FileSystemSortState = {
  direction: "asc",
  key: "name",
};
// Primary key per the active sort; ties (and missing metadata) fall back to
// the name order so results stay stable. The name tiebreak ignores the
// direction, like Finder.
function compareEntriesBySort(
  left: FileSystemEntry,
  right: FileSystemEntry,
  sort: FileSystemSortState,
) {
  let result = 0;
  switch (sort.key) {
    case "kind": {
      result = entryKindLabel(left).localeCompare(
        entryKindLabel(right),
        undefined,
        {
          sensitivity: "base",
        },
      );

      break;
    }
    case "name": {
      result = compareEntryNames(left, right);

      break;
    }
    case "size": {
      // Folders have no byte size; group them at the small end.
      const leftSize = left.kind === "file" ? (left.size ?? 0) : -1;
      const rightSize = right.kind === "file" ? (right.size ?? 0) : -1;
      result = leftSize - rightSize;

      break;
    }
    case "createdAt":
    case "openedAt":
    case "updatedAt":
    default: {
      result =
        entrySortTimestamp(left, sort.key) -
        entrySortTimestamp(right, sort.key);
    }
  }
  if (result === 0) return compareEntryNames(left, right);
  return sort.direction === "asc" ? (result < 0 ? -1 : 1) : result < 0 ? 1 : -1;
}
export function defaultSortDirection(key: FileSystemSortKey) {
  return (
    [OPENED_SORT_OPTION, ...SORT_OPTIONS].find((option) => option.key === key)
      ?.defaultDirection ?? "asc"
  );
}
function entrySortTimestamp(
  entry: FileSystemEntry,
  key: "createdAt" | "openedAt" | "updatedAt",
) {
  // The recents list only files, so a folder has no `openedAt` to read.
  const value =
    key === "openedAt"
      ? entry.kind === "file"
        ? entry.openedAt
        : undefined
      : entry[key];
  const time = value ? Date.parse(value) : Number.NaN;
  return Number.isNaN(time) ? 0 : time;
}
/** By group rank, then by the sort the person chose. */
export function compareRankThenSort(
  ranks: ReadonlyMap<string, number>,
  sort: FileSystemSortState,
  left: FileSystemEntry,
  right: FileSystemEntry,
) {
  const byRank = (ranks.get(left.path) ?? 0) - (ranks.get(right.path) ?? 0);
  return byRank === 0 ? compareEntriesBySort(left, right, sort) : byRank;
}
