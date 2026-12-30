import { MiddleTruncate } from "@/client/components/middle-truncate";
import { ResizeHandle } from "@/client/components/resize-handle";
import { DROP_LOOK } from "@/client/components/window/drag/tone";
import { Spinner } from "@/client/components/ui/spinner";
import { fontOf, layoutWidth, textWidth } from "@/client/lib/middle-truncate";
import { joinedRowClassName, rowJoins } from "@/client/lib/joined-rows";
import { cn } from "@/client/lib/utils";
import { ChevronRight } from "lucide-react";
import * as React from "react";
import { runHits } from "./file-system-marquee";

import type {
  FileSystemEntry,
  FileSystemIndex,
  FileSystemItem,
  FolderEntry,
  MarqueeControl,
} from "./file-system-types";
import type { Grouping } from "./file-system-grouping";
import { folderHasChildren, shownName } from "./file-system-index";
import { FileSystemRowGlyph } from "./file-system-row-glyph";
import {
  BookmarkedMark,
  NotDownloadedMark,
  isNotDownloaded,
  type FileSystemViewProps,
  MENU_TARGET_CLASSNAME,
  type RenderNameField,
  type RowGestures,
  SELECTED_ROW_CLASSNAME,
  SELECTED_ROW_SECONDARY_CLASSNAME,
  selectionModeOf,
} from "./file-system-view";
import {
  scrollIndexIntoView,
  useMarquee,
  useVirtualWindow,
} from "./file-system-view-hooks";
import { InlineScrollArea2 } from "./file-system-scroll-area";

// Column row geometry (px at the default 16px root font size).
const COLUMN_PADDING = 6; // p-1.5
const COLUMN_ROW_HEIGHT = 28; // h-7
const COLUMN_ROW_GAP = 1; // gap-px
const COLUMN_ROW_STRIDE = COLUMN_ROW_HEIGHT + COLUMN_ROW_GAP;
// Grouped, the column is windowed in half rows: a row takes two, the first
// heading three and every later one five, the Finder's room between groups.
const COLUMN_UNIT = COLUMN_ROW_STRIDE / 2;
const ROW_UNITS = 2;
const FIRST_HEADING_UNITS = 3;
const HEADING_UNITS = 5;
// Memoized with scalar selection props: pressing into a deep trail only
// re-renders the columns whose rows actually change.
export const COLUMN_WIDTH_DEFAULT = 240;
const COLUMN_WIDTH_MIN = 160;
const COLUMN_WIDTH_MAX = 640;
const clampColumnWidth = (width: number) =>
  Math.round(Math.min(COLUMN_WIDTH_MAX, Math.max(COLUMN_WIDTH_MIN, width)));
// What a row takes beside its name: the column's padding and border, the
// row's own padding, and the icon with its gap; then each mark it can have.
const ROW_CHROME = 2 * COLUMN_PADDING + 1 + 2 * 8 + 16 + 8;
const BOOKMARK_ROOM = 12 + 4; // size-3 mr-1
const CLOUD_ROOM = 14 + 6; // size-3.5 ml-1.5
const CHEVRON_ROOM = 14 + 8; // size-3.5 gap-2
/**
 * The width that shows every name in a column whole, within the bounds a
 * drag has. Only the rows in view are drawn, so the widest is found by the
 * canvas and that one alone is laid out, which a font's alternate letters
 * can make wider. `drawnName` is any row's name, for the font.
 */
export function fittingColumnWidth(
  entries: readonly FileSystemEntry[],
  drawnName: Element,
  {
    index,
    isBookmarked,
  }: {
    index: FileSystemIndex;
    isBookmarked?: FileSystemViewProps["isBookmarked"];
  },
) {
  const font = fontOf(drawnName);
  let widest = { name: "", room: 0, total: 0 };
  for (const entry of entries) {
    const name = shownName(entry);
    const room =
      (isBookmarked?.(entry) ? BOOKMARK_ROOM : 0) +
      (isNotDownloaded(entry) ? CLOUD_ROOM : 0) +
      (entry.kind === "folder" && folderHasChildren(index, entry)
        ? CHEVRON_ROOM
        : 0);
    const total = textWidth(name, font) + room;
    if (total > widest.total) widest = { name, room, total };
  }
  const probe = document.createElement("span");
  probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre";
  probe.textContent = widest.name;
  drawnName.append(probe);
  const nameWidth = layoutWidth(probe);
  probe.remove();
  return clampColumnWidth(Math.ceil(nameWidth + widest.room) + ROW_CHROME);
}
export const FileSystemColumn = React.memo(function FileSystemColumn({
  draggable,
  entries,
  grouping,
  index,
  isBookmarked,
  download,
  isDropTarget,
  isLoading,
  marquee,
  menuTargetChildPath,
  onFolderHover,
  onItemContextMenu,
  onFit,
  onOpen,
  onResize,
  onSelect,
  ownFolder,
  path,
  renamingChildPath,
  renderNameField,
  rowGestures,
  rowRefs,
  selectedChildPath,
  selection,
  tabStopChildPath,
  trailChildPath,
  width,
}: {
  draggable: boolean;
  entries: FileSystemEntry[];
  grouping: Grouping | null;
  index: FileSystemIndex;
  isBookmarked?: FileSystemViewProps["isBookmarked"];
  download?: FileSystemViewProps["download"];
  /** Whether a drop is aimed at the folder this column lists. */
  isDropTarget: boolean;
  isLoading: boolean;
  marquee: MarqueeControl;
  menuTargetChildPath: null | string;
  onFolderHover?: (folderPath: string) => void;
  onItemContextMenu?: (item: FileSystemItem, event: React.MouseEvent) => void;
  onOpen: (entry: FileSystemEntry) => void;
  /** Asks for the width that fits this column's names, or each open column's own. */
  onFit: (columnPath: string, isForAll: boolean) => void;
  /** Sets this column's width, or every column's. */
  onResize: (columnPath: string, width: number, isForAll: boolean) => void;
  onSelect: FileSystemViewProps["onSelect"];
  /** The folder this column lists, selected by a press past its rows; null for the first column. */
  ownFolder: FolderEntry | null;
  /** The path of the folder this column lists. */
  path: string;
  renamingChildPath: null | string;
  renderNameField: RenderNameField;
  rowGestures: RowGestures;
  rowRefs: React.RefObject<Map<string, HTMLButtonElement>>;
  /** The row the keyboard is on, when it is in this column. */
  selectedChildPath: null | string;
  /** Everything selected, when it is in this column. */
  selection: null | ReadonlySet<string>;
  tabStopChildPath: null | string;
  trailChildPath: null | string;
  width: number;
}) {
  const columnRef = React.useRef<HTMLDivElement | null>(null);
  const isResizingAllRef = React.useRef(false);
  const viewportRef = React.useRef<HTMLDivElement | null>(null);
  // Grouped, each group stands under its heading, the first at the top of
  // the column, as the Finder's columns do; a column of one group has none.
  const lines = React.useMemo(() => {
    const labels = grouping
      ? entries.map((entry) => grouping(entry).label)
      : null;
    const isGrouped = labels !== null && new Set(labels).size > 1;
    const out: Array<{
      line: FileSystemEntry | { heading: string };
      unit: number;
      units: number;
    }> = [];
    // The line each half row belongs to, for a drag down the column.
    const lineAtUnit: number[] = [];
    let unit = 0;
    const push = (
      line: FileSystemEntry | { heading: string },
      units: number,
    ) => {
      for (let at = 0; at < units; at += 1) lineAtUnit.push(out.length);
      out.push({ line, unit, units });
      unit += units;
    };
    entries.forEach((entry, at) => {
      if (isGrouped && (at === 0 || labels[at] !== labels[at - 1])) {
        push(
          { heading: labels[at] ?? "" },
          at === 0 ? FIRST_HEADING_UNITS : HEADING_UNITS,
        );
      }
      push(entry, ROW_UNITS);
    });
    return { lineAtUnit, out, unitCount: unit };
  }, [entries, grouping]);
  const { end, start } = useVirtualWindow({
    count: lines.unitCount,
    itemStride: COLUMN_UNIT,
    leadingPx: COLUMN_PADDING,
    overscan: 20,
    viewportRef,
  });
  const visible = lines.out.filter(
    (line) => line.unit + line.units > start && line.unit < end,
  );
  // A drag up or down the column takes the run of rows it passes here, and
  // only here, the way the Finder's columns pick several in one column.
  const rowsRef = React.useRef<HTMLDivElement | null>(null);
  const marqueeDrag = useMarquee({
    containerRef: rowsRef,
    hitTest: (_, { from, to }) => [
      ...new Set(
        runHits({
          count: lines.unitCount,
          from: from.y,
          stride: COLUMN_UNIT,
          to: to.y,
        }).flatMap((at) => {
          const line = lines.out[lines.lineAtUnit[at] ?? -1]?.line;
          return line && !("heading" in line) ? [line.path] : [];
        }),
      ),
    ],
    marquee,
    shape: "run",
    viewportRef,
  });
  // Keyboard navigation can select a row this column hasn't mounted; scroll
  // it into the viewport so it mounts and the pending-focus effect can land.
  React.useLayoutEffect(() => {
    if (!selectedChildPath) return;
    scrollIndexIntoView({
      index:
        lines.out.find(
          ({ line }) => !("heading" in line) && line.path === selectedChildPath,
        )?.unit ?? -1,
      itemSize: COLUMN_ROW_HEIGHT,
      itemStride: COLUMN_UNIT,
      leadingPx: COLUMN_PADDING,
      viewport: viewportRef.current,
    });
  }, [lines, selectedChildPath]);
  return (
    <div
      // Never wider than the view: the trail scrolls to its right end, which
      // would leave a wider column's names off the left edge.
      className="relative max-w-[100cqw] shrink-0 border-r"
      // The folder the column lists, for a drop on its empty space; the first
      // column's is the browser's own.
      data-file-system-folder={ownFolder?.path ?? ""}
      ref={columnRef}
      style={{ width }}
    >
      {isDropTarget ? (
        <div
          className={cn(
            "pointer-events-none absolute inset-0 z-10",
            DROP_LOOK.open,
          )}
        />
      ) : null}
      <InlineScrollArea2
        className="h-full w-full"
        orientation="vertical"
        overlay={marqueeDrag.overlay}
        viewportClassName="p-1.5"
        viewportProps={{
          "aria-label": "Files",
          // A press past the rows goes back to the folder the column lists,
          // as in the Finder, and in the first column to nothing; one with
          // ⌘ or Shift held keeps the selection. Dragged up, it selects the
          // run of rows from the last to the pointer, in this column.
          onPointerDown: (event) => {
            if (
              event.button !== 0 ||
              !(event.target instanceof HTMLElement) ||
              event.target.closest("[data-file-system-item], input")
            ) {
              return;
            }
            const isPlain = selectionModeOf(event) === null;
            if (isPlain) onSelect(ownFolder);
            marqueeDrag.start(event, {
              order: () => entries.map((entry) => entry.path),
            });
          },
          role: "listbox",
        }}
        viewportRef={viewportRef}
      >
        {isLoading && entries.length === 0 ? (
          // A column still being read is left blank, as the Finder leaves
          // one, and only a slow read turns a ring in it.
          <div className="flex justify-center py-3" role="status">
            <Spinner className="size-4 text-muted-foreground" delay={1000} />
          </div>
        ) : (
          <div
            className="relative"
            ref={rowsRef}
            style={{
              height:
                lines.unitCount > 0
                  ? lines.unitCount * COLUMN_UNIT - COLUMN_ROW_GAP
                  : undefined,
            }}
          >
            {visible.map(({ line, unit, units }) => {
              // Half rows can land between pixels; each line is drawn on one.
              const top = Math.round(unit * COLUMN_UNIT);
              if ("heading" in line) {
                // In line with the rows' names rather than their icons, and
                // nearer the group it names than the one above it.
                return (
                  <div
                    aria-hidden
                    className="absolute inset-x-0 flex items-end pr-2 pb-3.5 pl-8 text-xs font-semibold text-muted-foreground"
                    key={`heading:${line.heading}`}
                    style={{
                      height:
                        Math.round((unit + units) * COLUMN_UNIT) -
                        top -
                        COLUMN_ROW_GAP,
                      top,
                    }}
                  >
                    <span className="truncate">{line.heading}</span>
                  </div>
                );
              }
              const entry = line;
              const isSelected = selection?.has(entry.path) ?? false;
              const isOnTrail =
                entry.kind === "folder" && entry.path === trailChildPath;
              const glyph = (
                <span className="flex size-4 shrink-0 items-center justify-center">
                  <FileSystemRowGlyph entry={entry} />
                </span>
              );
              const rowClassName =
                "absolute inset-x-0 flex h-7 items-center gap-2 rounded-md px-2 py-1 text-left text-sm outline-none [--row-join-gap:1px]";
              // A run of selected rows is one block, across the gap between
              // them; a heading between two keeps them apart.
              const joined = joinedRowClassName(
                rowJoins(
                  lines.out,
                  lines.lineAtUnit[unit] ?? -1,
                  (each) =>
                    !("heading" in each.line) &&
                    (selection?.has(each.line.path) ?? false),
                ),
              );
              if (entry.path === renamingChildPath) {
                // The row keeps its place while its name is typed over, so
                // nothing above or below it moves.
                return (
                  <div
                    className={cn(rowClassName, SELECTED_ROW_CLASSNAME, joined)}
                    key={entry.path}
                    style={{ top }}
                  >
                    {glyph}
                    {renderNameField(entry, "-mx-0.5")}
                  </div>
                );
              }
              return (
                <button
                  aria-selected={isSelected}
                  className={cn(
                    rowClassName,
                    isSelected
                      ? SELECTED_ROW_CLASSNAME
                      : isOnTrail
                        ? "bg-accent"
                        : "hover:bg-accent/50",
                    joined,
                    entry.path === menuTargetChildPath && MENU_TARGET_CLASSNAME,
                  )}
                  data-file-system-item={entry.path}
                  draggable={draggable}
                  key={entry.path}
                  onClick={(event) => {
                    rowGestures.click(entry, event, () => entries);
                  }}
                  // Right-clicking marks what the menu acts on without
                  // moving the selection, the way the Finder does.
                  onContextMenu={(event) => {
                    onItemContextMenu?.(entry, event);
                  }}
                  onDoubleClick={() => {
                    rowGestures.doubleClick();
                    onOpen(entry);
                  }}
                  onPointerEnter={() => {
                    if (entry.kind === "folder") onFolderHover?.(entry.path);
                  }}
                  // Selecting on press (mouse only) starts mounting the
                  // child column a beat before mouseup. Touch keeps
                  // selection on the click so scroll gestures don't select.
                  onPointerDown={(event) => {
                    rowGestures.press(entry, event, () => entries);
                  }}
                  ref={(element) => {
                    if (element) {
                      rowRefs.current.set(entry.path, element);
                    } else {
                      rowRefs.current.delete(entry.path);
                    }
                  }}
                  role="option"
                  style={{ top }}
                  tabIndex={entry.path === tabStopChildPath ? 0 : -1}
                  type="button"
                >
                  {glyph}
                  <span
                    className="flex min-w-0 flex-1"
                    data-file-system-name=""
                  >
                    {isBookmarked?.(entry) && (
                      <BookmarkedMark className="mr-1 size-3 self-center" />
                    )}
                    <MiddleTruncate
                      extension={entry.kind === "file"}
                      text={shownName(entry)}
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
                  {entry.kind === "folder" &&
                  folderHasChildren(index, entry) ? (
                    <ChevronRight
                      className={cn(
                        "size-3.5 shrink-0",
                        isSelected
                          ? SELECTED_ROW_SECONDARY_CLASSNAME
                          : "text-muted-foreground/60",
                      )}
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
        )}
      </InlineScrollArea2>
      {/* The edge drags this column, and with Option held every column; a
          double-click fits it, or each of them, to the names, as in the
          Finder. */}
      <ResizeHandle
        className="right-0 translate-x-1/2"
        // As shown, which the cap can make narrower than the width set.
        getWidth={() => columnRef.current?.offsetWidth ?? width}
        grows="right"
        onReset={({ altKey }) => {
          onFit(path, altKey);
        }}
        onResize={(next) => {
          onResize(path, clampColumnWidth(next), isResizingAllRef.current);
        }}
        onResizeStart={({ altKey }) => {
          isResizingAllRef.current = altKey;
        }}
      />
    </div>
  );
});
