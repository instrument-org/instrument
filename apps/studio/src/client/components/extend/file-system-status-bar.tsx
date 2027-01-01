import { displayLocale } from "@/client/lib/display-locale";
import { FOLLOWS_SLIDE } from "@/client/lib/page-width-hold";
import { osConventions } from "@/client/lib/utils";

import { formatFreeSpace } from "./file-system-format";
import type { FileSystemProps } from "./file-system-types";

/**
 * How many things the folder on screen lists, how many of them are selected,
 * and how much room the disk it is on has, along the bottom as the Finder's
 * status bar says it. In the columns the folder is the column the selection
 * is in; in the list it is every item drawn, those open in place under a
 * folder included.
 */
export function FileSystemStatusBar({
  count,
  freeSpace,
  isPending,
  partialFolder,
  selected,
}: {
  count: number;
  freeSpace: FileSystemProps["freeSpace"];
  /** The folder or the search is still being read, whose count would be part of one: no count is shown. */
  isPending: boolean;
  partialFolder: FileSystemProps["partialFolder"];
  selected: number;
}) {
  const isBlank = isPending || freeSpace === null;
  const counted = count.toLocaleString(displayLocale);
  const listed =
    selected > 0
      ? `${selected.toLocaleString(displayLocale)} of ${counted} selected`
      : partialFolder
        ? `${counted} most recent of ${partialFolder.total.toLocaleString(displayLocale)} items`
        : `${counted} ${count === 1 ? "item" : "items"}`;
  return (
    <div
      className="h-6 shrink-0 border-t px-3 text-xs text-muted-foreground tabular-nums"
      data-file-system-status=""
    >
      <div
        className="flex h-full items-center justify-center gap-2"
        {...{ [FOLLOWS_SLIDE]: 320 }}
      >
        {isBlank ? null : (
          <span className="truncate">
            {freeSpace === undefined
              ? listed
              : `${listed}, ${formatFreeSpace(freeSpace)} ${osConventions().freeSpaceWord}`}
          </span>
        )}
        {partialFolder && !isBlank ? (
          <button
            className="shrink-0 text-foreground hover:underline"
            onClick={partialFolder.action.onPress}
            type="button"
          >
            {partialFolder.action.label}
          </button>
        ) : null}
      </div>
    </div>
  );
}
