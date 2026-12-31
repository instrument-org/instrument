import { MiddleTruncate } from "@/client/components/middle-truncate";
import { joinedRowClassName, rowJoins } from "@/client/lib/joined-rows";
import { cn, osConventions } from "@/client/lib/utils";
import * as React from "react";

import type {
  FileSystemEntry,
  FileSystemListColumn,
} from "./file-system-types";
import { fileKindLabel } from "./file-system-kinds";
import { shownName } from "./file-system-index";
import { FileSystemFolderGlyph, FileTypeIcon } from "./file-system-icons";
import { FittedFileVisual } from "./file-system-file-visual";
import { WithProgressRing } from "./file-system-progress-ring";
import {
  BookmarkedMark,
  NotDownloadedMark,
  isNotDownloaded,
  type FileSystemViewProps,
  MENU_TARGET_CLASSNAME,
  SELECTED_ROW_CLASSNAME,
  SELECTED_ROW_SECONDARY_CLASSNAME,
  selectionModeOf,
} from "./file-system-view";
import {
  scrollIndexIntoView,
  useFocusWhenDrawn,
  useListingNav,
  useVirtualWindow,
} from "./file-system-view-hooks";
import { listCellText } from "./file-system-list-columns";
import { InlineScrollArea2 } from "./file-system-scroll-area";

// List geometry: a row of two lines, a group's heading half as tall, so the
// windowing steps in headings.
const TITLED_ROW_HEIGHT = 52;
const TITLED_HEADING_HEIGHT = 26;
const TITLED_ROW_UNITS = TITLED_ROW_HEIGHT / TITLED_HEADING_HEIGHT;
/** What a List row says first: the title the file gives itself, else its name. */
function titledName(entry: FileSystemEntry) {
  return entry.kind === "file" && entry.title ? entry.title : shownName(entry);
}
/**
 * The List: each file on two lines, its own title over its name, led by its
 * picture, with whatever the folder is sorted by at the end of the second
 * line, so it needs no column headers. A file with no title of its own leads with its name, and its
 * kind goes under it. Folders are walked into rather than opened in place.
 */
export function FileSystemListView({
  draggable,
  entries,
  grouping,
  isBookmarked,
  download,
  listingNavRef,
  menuTargetPath,
  moveFocusWithSelection,
  onFolderHover,
  onItemContextMenu,
  onOpen,
  onSelect,
  renamingPath,
  renderNameField,
  rowGestures,
  selectedPath,
  selection,
  sort,
}: FileSystemViewProps) {
  const viewportRef = React.useRef<HTMLDivElement | null>(null);
  const rowRefs = React.useRef(new Map<string, HTMLDivElement>());
  const focusRow = useFocusWhenDrawn(rowRefs, {
    enabled: moveFocusWithSelection,
    preventScroll: true,
  });
  // Grouped, each group after the first stands under its heading, and the
  // one scrolled into is named over the list. A folder of one group has none.
  const lines = (() => {
    const out: Array<
      | {
          /** Where the row is among the lines. */
          at: number;
          entry: FileSystemEntry;
          group?: string;
          stripe: boolean;
          unit: number;
        }
      | { heading: string; unit: number }
    > = [];
    const groups = grouping
      ? new Set(entries.map((entry) => grouping(entry).label))
      : null;
    const isGrouped = groups !== null && groups.size > 1;
    let unit = 0;
    let lastGroup: null | string = null;
    let inGroup = 0;
    for (const entry of entries) {
      const group = isGrouped && grouping ? grouping(entry).label : undefined;
      if (group !== undefined && group !== lastGroup) {
        if (lastGroup !== null) {
          out.push({ heading: group, unit });
          unit += 1;
        }
        lastGroup = group;
        inGroup = 0;
      }
      out.push({
        at: out.length,
        entry,
        stripe: inGroup % 2 === 1,
        unit,
        ...(group === undefined ? {} : { group }),
      });
      unit += TITLED_ROW_UNITS;
      inGroup += 1;
    }
    return { isGrouped, out, unitCount: unit };
  })();
  const { end, start } = useVirtualWindow({
    count: lines.unitCount,
    itemStride: TITLED_HEADING_HEIGHT,
    overscan: 16,
    viewportRef,
  });
  const visible = lines.out.filter(
    (line) =>
      line.unit + ("entry" in line ? TITLED_ROW_UNITS : 1) > start &&
      line.unit < end,
  );
  const [topUnit, setTopUnit] = React.useState(0);
  const groupAtTop = lines.isGrouped
    ? lines.out.findLast(
        (
          line,
        ): line is {
          at: number;
          entry: FileSystemEntry;
          group?: string;
          stripe: boolean;
          unit: number;
        } => "entry" in line && line.unit <= topUnit,
      )?.group
    : undefined;
  const selectedIndex = entries.findIndex(
    (entry) => entry.path === selectedPath,
  );
  const selectedUnit = lines.out.find(
    (line) => "entry" in line && line.entry.path === selectedPath,
  )?.unit;
  React.useLayoutEffect(() => {
    if (selectedUnit === undefined) return;
    scrollIndexIntoView({
      index: selectedUnit,
      itemSize: TITLED_ROW_HEIGHT,
      itemStride: TITLED_HEADING_HEIGHT,
      viewport: viewportRef.current,
    });
  }, [selectedUnit]);
  // Up and down walk the rows; left and right go nowhere.
  useListingNav(listingNavRef, {
    move: (direction) => {
      if (direction === "left" || direction === "right") return false;
      if (selectedIndex === -1) {
        const arrival = entries.at(
          direction === "up" && osConventions().files.macSelection ? -1 : 0,
        );
        return arrival ? { entry: arrival, order: null } : true;
      }
      const next = entries[selectedIndex + (direction === "up" ? -1 : 1)];
      return next ? { entry: next, order: entries } : true;
    },
    nameOf: titledName,
    reveal: (entry) => {
      focusRow(entry.path);
    },
    rows: entries,
  });
  const sortedColumn: FileSystemListColumn =
    sort.key === "name" || sort.key === "openedAt" ? "updatedAt" : sort.key;
  const tabStopPath = visible.some(
    (line) => "entry" in line && line.entry.path === selectedPath,
  )
    ? selectedPath
    : (visible.find((line) => "entry" in line)?.entry.path ?? null);
  const renderRow = (line: {
    at: number;
    entry: FileSystemEntry;
    group?: string;
    stripe: boolean;
    unit: number;
  }) => {
    const { entry } = line;
    const isSelected = selection.has(entry.path);
    // A run of selected rows is one block; a heading between two keeps them
    // apart.
    const joins = rowJoins(
      lines.out,
      line.at,
      (each) => "entry" in each && selection.has(each.entry.path),
    );
    const isRenaming = entry.path === renamingPath;
    const hasTitle = entry.kind === "file" && Boolean(entry.title);
    const secondary = isSelected
      ? SELECTED_ROW_SECONDARY_CLASSNAME
      : "text-muted-foreground";
    return (
      <div
        aria-selected={isSelected}
        className={cn(
          "absolute inset-x-1.5 flex items-center gap-2.5 rounded-md pr-2 pl-1.5 outline-none",
          isSelected
            ? SELECTED_ROW_CLASSNAME
            : line.stripe && "bg-foreground/[0.035]",
          joinedRowClassName(joins),
          entry.path === menuTargetPath && MENU_TARGET_CLASSNAME,
        )}
        data-file-system-item={entry.path}
        draggable={draggable && !isRenaming}
        key={entry.path}
        onClick={(event) => {
          rowGestures.click(entry, event, () => entries);
        }}
        onContextMenu={(event) => {
          onItemContextMenu?.(entry, event);
        }}
        onDoubleClick={() => {
          rowGestures.doubleClick();
          onOpen(entry);
        }}
        onPointerDown={(event) => {
          rowGestures.press(entry, event, () => entries);
        }}
        onPointerEnter={() => {
          if (entry.kind === "folder") onFolderHover?.(entry.path);
        }}
        ref={(element) => {
          if (element) {
            rowRefs.current.set(entry.path, element);
          } else {
            rowRefs.current.delete(entry.path);
          }
        }}
        role="option"
        style={{
          height: TITLED_ROW_HEIGHT,
          top: line.unit * TITLED_HEADING_HEIGHT,
        }}
        tabIndex={entry.path === tabStopPath ? 0 : -1}
      >
        <span
          className="flex h-10 w-8 shrink-0 items-center justify-center"
          data-file-system-glyph=""
        >
          <WithProgressRing progress={entry.progress}>
            {entry.kind === "folder" ? (
              <FileSystemFolderGlyph
                className="h-7 w-auto drop-shadow-xs"
                src={entry.glyphSrc}
              />
            ) : (
              <FittedFileVisual
                box={{ height: 2.375, width: 2 }}
                className="rounded-xs shadow-xs"
                file={entry}
                // A blank page with its corner turned down, so it reads as a
                // file with nothing to show rather than a picture still on
                // the way; the line under the title already says what kind
                // of file it is.
                generic={
                  <div className="relative size-full bg-card [clip-path:polygon(0_0,calc(100%_-_0.5rem)_0,100%_0.5rem,100%_100%,0_100%)]">
                    <div className="absolute top-0 right-0 size-2 bg-linear-to-bl from-transparent from-50% to-foreground/14 to-50%" />
                  </div>
                }
                pageClassName="w-7.5"
              />
            )}
          </WithProgressRing>
        </span>
        {entry.kind === "folder" ? (
          // A folder has no title of its own and no kind worth a line, so
          // its name stands alone in the row, as in the table.
          <span className="flex min-w-0 flex-1 items-center gap-2">
            {isRenaming ? (
              renderNameField(entry, "-ml-0.5 h-5")
            ) : (
              <span
                className="flex min-w-0 flex-1 text-sm leading-5 font-medium"
                data-file-system-name=""
              >
                {isBookmarked?.(entry) && (
                  <BookmarkedMark className="mr-1 size-3.5 self-center" />
                )}
                <MiddleTruncate text={shownName(entry)} />
                {isNotDownloaded(entry) && (
                  <NotDownloadedMark
                    className="ml-1.5 size-3.5 self-center"
                    {...(download === undefined
                      ? {}
                      : { download: () => download(entry) })}
                  />
                )}
              </span>
            )}
            <span className={cn("shrink-0 text-xs tabular-nums", secondary)}>
              {listCellText(entry, sortedColumn)}
            </span>
          </span>
        ) : (
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            {isRenaming ? (
              renderNameField(entry, "-ml-0.5 h-5")
            ) : (
              <span
                className="flex min-h-5 min-w-0 text-sm leading-5 font-medium"
                data-file-system-name=""
              >
                {isBookmarked?.(entry) && (
                  <BookmarkedMark className="mr-1 size-3.5 self-center" />
                )}
                <MiddleTruncate
                  extension={!entry.title}
                  text={entry.isTitleUnread ? "" : titledName(entry)}
                />
                {isNotDownloaded(entry) && (
                  <NotDownloadedMark
                    className="ml-1.5 size-3.5 self-center"
                    {...(download === undefined
                      ? {}
                      : { download: () => download(entry) })}
                  />
                )}
              </span>
            )}
            <span
              className={cn(
                "flex min-w-0 items-center gap-1.5 text-xs leading-4",
                secondary,
              )}
            >
              {/* The type's icon, since the row's own picture is beside it. */}
              <span className="flex size-3.5 shrink-0 items-center justify-center">
                <FileTypeIcon
                  className="size-4"
                  {...(entry.contentType === undefined
                    ? {}
                    : { contentType: entry.contentType })}
                  fileName={entry.name}
                />
              </span>
              <span className="min-w-0 flex-1 truncate">
                {entry.isTitleUnread
                  ? null
                  : hasTitle
                    ? shownName(entry)
                    : fileKindLabel(entry)}
              </span>
              <span className="shrink-0 tabular-nums">
                {listCellText(entry, sortedColumn)}
              </span>
            </span>
          </span>
        )}
      </div>
    );
  };
  return (
    <div className="relative flex size-full flex-col">
      {groupAtTop === undefined ? null : (
        <div
          aria-hidden
          className="flex h-6.5 shrink-0 items-end border-b border-border px-3 pb-1 text-xs font-semibold text-muted-foreground"
        >
          <span className="truncate">{groupAtTop}</span>
        </div>
      )}
      <InlineScrollArea2
        className="min-h-0 flex-1"
        orientation="vertical"
        viewportProps={{
          "aria-label": "Files",
          // A press past the rows lets go of the selection, as in the Finder;
          // one with ⌘ or Shift held keeps it.
          onPointerDown: (event) => {
            if (
              event.button === 0 &&
              event.target instanceof HTMLElement &&
              !event.target.closest('[role="option"], input') &&
              selectionModeOf(event) === null
            ) {
              onSelect(null);
            }
          },
          onScroll: (event) => {
            setTopUnit(
              Math.floor(event.currentTarget.scrollTop / TITLED_HEADING_HEIGHT),
            );
          },
          role: "listbox",
        }}
        viewportRef={viewportRef}
      >
        <div
          className="relative my-1"
          data-file-system-listing=""
          style={{ height: lines.unitCount * TITLED_HEADING_HEIGHT }}
        >
          {visible.map((line) =>
            "entry" in line ? (
              renderRow(line)
            ) : (
              <div
                aria-hidden
                className="absolute inset-x-0 flex items-end px-3 pb-1 text-xs font-semibold text-muted-foreground"
                key={`heading:${line.heading}`}
                style={{
                  height: TITLED_HEADING_HEIGHT,
                  top: line.unit * TITLED_HEADING_HEIGHT,
                }}
              >
                <span className="truncate">{line.heading}</span>
              </div>
            ),
          )}
        </div>
      </InlineScrollArea2>
    </div>
  );
}
