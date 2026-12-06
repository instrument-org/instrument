import type { FileSystemProps } from "./file-system-types";

/**
 * How many things the folder on screen lists, and how many of them are
 * selected, along the bottom as the Finder's status bar says it. In the
 * columns the folder is the column the selection is in; in the list it is
 * every item drawn, those open in place under a folder included.
 */
export function FileSystemStatusBar({
  count,
  partialFolder,
  searchPending,
  selected,
}: {
  count: number;
  partialFolder: FileSystemProps["partialFolder"];
  /** A search still being read, whose count would be part of one: no count is shown. */
  searchPending: boolean;
  selected: number;
}) {
  const counted = count.toLocaleString();
  return (
    <div
      className="flex h-6 shrink-0 items-center justify-center gap-2 border-t px-3 text-xs text-muted-foreground tabular-nums"
      data-file-system-status=""
    >
      {searchPending ? null : (
        <span className="truncate">
          {selected > 0
            ? `${selected.toLocaleString()} of ${counted} selected`
            : partialFolder
              ? `${counted} most recent of ${partialFolder.total.toLocaleString()} items`
              : `${counted} ${count === 1 ? "item" : "items"}`}
        </span>
      )}
      {partialFolder && !searchPending ? (
        <button
          className="shrink-0 text-foreground hover:underline"
          onClick={partialFolder.action.onPress}
          type="button"
        >
          {partialFolder.action.label}
        </button>
      ) : null}
    </div>
  );
}
