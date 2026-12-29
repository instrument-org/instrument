import { TwoLineTruncate } from "@/client/components/middle-truncate";
import { cn, osConventions } from "@/client/lib/utils";
import * as React from "react";
import { gridNeighbor } from "./file-system-grid";
import { gridTileSpan, overlaps } from "./file-system-marquee";

import type { FileSystemEntry } from "./file-system-types";
import { shownName } from "./file-system-index";
import { FileSystemFolderGlyph } from "./file-system-icons";
import { FittedFileVisual } from "./file-system-file-visual";
import { WithProgressRing } from "./file-system-progress-ring";
import {
  BookmarkedMark,
  type FileSystemViewProps,
  NotDownloadedMark,
  isNotDownloaded,
  SELECTED_ROW_CLASSNAME,
  selectionModeOf,
} from "./file-system-view";
import {
  scrollIndexIntoView,
  useFocusWhenDrawn,
  useListingNav,
  useMarquee,
  useVirtualWindow,
} from "./file-system-view-hooks";
import { InlineScrollArea2 } from "./file-system-scroll-area";

// Icon grid geometry (px at the default 16px root font size). Tiles have a
// fixed height — a 4rem glyph box plus a reserved two-line label — so rows
// share one stride and the grid can window cleanly.
const ICON_GRID_PADDING = 12; // p-3
const ICON_MIN_TILE_WIDTH = 104; // 6.5rem
const ICON_TILE_GAP_X = 4; // gap-x-1
const ICON_TILE_HEIGHT = 102; // h-16 glyph box + gap-1.5 + two text-xs lines
const ICON_TILE_WIDTH = 80; // the glyph box, w-20
const ICON_ROW_GAP = 12; // gap-y-3
const ICON_ROW_STRIDE = ICON_TILE_HEIGHT + ICON_ROW_GAP;
// Grouped, the grid steps in thirds of a row: a heading takes one, a row of
// tiles three.
const ICON_ROW_UNITS = 3;
const ICON_UNIT = ICON_ROW_STRIDE / ICON_ROW_UNITS;
export function FileSystemIconsView({
  draggable,
  entries,
  grouping,
  isBookmarked,
  download,
  listingNavRef,
  marquee,
  menuTargetPath,
  moveFocusWithSelection,
  onItemContextMenu,
  onOpen,
  onSelect,
  renamingPath,
  renderNameField,
  rowGestures,
  selectedPath,
  selection,
}: FileSystemViewProps) {
  const itemRefs = React.useRef(new Map<string, HTMLButtonElement>());
  const viewportRef = React.useRef<HTMLDivElement | null>(null);
  const gridRef = React.useRef<HTMLDivElement | null>(null);
  // A tile the keyboard lands on may be outside the virtual window; the
  // selection effect scrolls it in, and the keyboard follows once it mounts.
  const focusTile = useFocusWhenDrawn(itemRefs, {
    enabled: moveFocusWithSelection,
    preventScroll: false,
  });
  useListingNav(listingNavRef, {
    move: (direction) => {
      const entry = gridNeighbor({
        byPlace: osConventions().files.macSelection,
        current: selectedPath,
        direction,
        entries,
        placeOf: (path) =>
          itemRefs.current.get(path)?.getBoundingClientRect() ?? null,
      });
      return entry ? { entry, order: entries } : false;
    },
    reveal: (entry) => {
      focusTile(entry.path);
    },
    rows: entries,
  });
  // The column count mirrors what `repeat(auto-fill, minmax(6.5rem, 1fr))`
  // produces (the CSS owns the actual layout) so item indices map to grid
  // rows — the windowing below depends on that mapping. It stays null until
  // the first client measure; server markup must not guess.
  const [columnCount, setColumnCount] = React.useState<null | number>(null);
  React.useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const available = viewport.clientWidth - ICON_GRID_PADDING * 2;
      setColumnCount(
        Math.max(
          1,
          Math.floor(
            (available + ICON_TILE_GAP_X) /
              (ICON_MIN_TILE_WIDTH + ICON_TILE_GAP_X),
          ),
        ),
      );
    };
    const observer = new ResizeObserver(update);
    update();
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);
  const resolvedColumnCount = columnCount ?? 1;
  const rowCount = Math.ceil(entries.length / resolvedColumnCount);
  // Grouped, each group stands under a heading with a rule over it, its
  // tiles wrapping onto as many rows as they take, where the Finder's sit in
  // one row that scrolls sideways until Show All. The grid is laid out in
  // thirds of a row of tiles, a heading taking one and a row three, so the
  // windowing still steps evenly. A folder of one group has no heading.
  const groupedLines = (() => {
    if (!grouping) return null;
    const sections: Array<{ entries: FileSystemEntry[]; label: string }> = [];
    for (const entry of entries) {
      const label = grouping(entry).label;
      const section = sections.at(-1);
      if (section?.label === label) {
        section.entries.push(entry);
      } else {
        sections.push({ entries: [entry], label });
      }
    }
    if (sections.length < 2) return null;
    const lines: Array<
      | { heading: string; isFirst: boolean; unit: number }
      | { row: FileSystemEntry[]; unit: number }
    > = [];
    let unit = 0;
    for (const [sectionIndex, section] of sections.entries()) {
      lines.push({ heading: section.label, isFirst: sectionIndex === 0, unit });
      unit += 1;
      for (let at = 0; at < section.entries.length; at += resolvedColumnCount) {
        lines.push({
          row: section.entries.slice(at, at + resolvedColumnCount),
          unit,
        });
        unit += ICON_ROW_UNITS;
      }
    }
    return { lines, unitCount: unit };
  })();
  const { end, start } = useVirtualWindow({
    count: groupedLines ? groupedLines.unitCount : rowCount,
    itemStride: groupedLines ? ICON_UNIT : ICON_ROW_STRIDE,
    leadingPx: ICON_GRID_PADDING,
    overscan: groupedLines ? ICON_ROW_UNITS * 4 : 4,
    viewportRef,
  });
  const visibleLines = groupedLines?.lines.filter(
    (line) =>
      line.unit + ("row" in line ? ICON_ROW_UNITS : 1) > start &&
      line.unit < end,
  );
  const visibleEntries = visibleLines
    ? visibleLines.flatMap((line) => ("row" in line ? line.row : []))
    : entries.slice(start * resolvedColumnCount, end * resolvedColumnCount);
  // A box dragged across the grid takes every tile whose glyph or name it
  // reaches, by where the tiles stand rather than which are drawn.
  const marqueeDrag = useMarquee({
    containerRef: gridRef,
    hitTest: (box) => {
      const width = gridRef.current?.offsetWidth ?? 0;
      const rows = groupedLines
        ? groupedLines.lines.flatMap((line) =>
            "row" in line
              ? [{ entries: line.row, top: line.unit * ICON_UNIT }]
              : [],
          )
        : Array.from({ length: rowCount }, (_, row) => ({
            entries: entries.slice(
              row * resolvedColumnCount,
              (row + 1) * resolvedColumnCount,
            ),
            top: row * ICON_ROW_STRIDE,
          }));
      return rows.flatMap(({ entries: rowEntries, top }) =>
        top <= box.y + box.height && box.y <= top + ICON_TILE_HEIGHT
          ? rowEntries.flatMap((entry, column) => {
              const span = gridTileSpan({
                column,
                columnCount: resolvedColumnCount,
                gap: ICON_TILE_GAP_X,
                tileWidth: ICON_TILE_WIDTH,
                width,
              });
              return overlaps(box, {
                ...span,
                height: ICON_TILE_HEIGHT,
                y: top,
              })
                ? [entry.path]
                : [];
            })
          : [],
      );
    },
    marquee,
    shape: "box",
    viewportRef,
  });
  // Selection can land outside the window (view switches, shrinking results);
  // bring its row back into the viewport so the tile mounts and is focusable.
  React.useLayoutEffect(() => {
    if (!selectedPath) return;
    const entryIndex = entries.findIndex(
      (entry) => entry.path === selectedPath,
    );
    if (entryIndex === -1) return;
    const groupedRow = groupedLines?.lines.find(
      (line) =>
        "row" in line && line.row.some((entry) => entry.path === selectedPath),
    );
    scrollIndexIntoView({
      index: groupedRow
        ? groupedRow.unit
        : Math.floor(entryIndex / resolvedColumnCount),
      itemSize: ICON_TILE_HEIGHT,
      itemStride: groupedRow ? ICON_UNIT : ICON_ROW_STRIDE,
      leadingPx: ICON_GRID_PADDING,
      viewport: viewportRef.current,
    });
  }, [entries, groupedLines, resolvedColumnCount, selectedPath]);
  // Roving tabindex: the grid is a single tab stop (the selected tile when
  // rendered, else the first rendered one), so Shift+Tab returns to the
  // toolbar like in the table.
  const tabStopPath = visibleEntries.some(
    (entry) => entry.path === selectedPath,
  )
    ? selectedPath
    : (visibleEntries[0]?.path ?? null);
  const renderTile = (entry: FileSystemEntry) => {
    const isSelected = selection.has(entry.path);
    const tileClassName =
      "group flex h-[6.375rem] flex-col items-center gap-1.5 outline-none";
    const glyph = (
      <span
        className={cn(
          "flex h-16 w-20 shrink-0 items-center justify-center rounded-lg p-1",
          isSelected && "bg-accent",
          entry.path === menuTargetPath && "ring-2 ring-brand-500",
        )}
      >
        <WithProgressRing progress={entry.progress}>
          {entry.kind === "folder" ? (
            <FileSystemFolderGlyph
              className="h-13 w-auto drop-shadow-sm"
              src={entry.glyphSrc}
            />
          ) : (
            <FittedFileVisual
              // The glyph box: as tall as it is, and as wide as a
              // landscape thumbnail is let fill it.
              box={{ height: 4, width: 4.75 }}
              className="rounded-sm shadow-xs"
              file={entry}
              pageClassName="w-12"
            />
          )}
        </WithProgressRing>
      </span>
    );
    if (entry.path === renamingPath) {
      // The tile keeps its place in the grid while its name is typed
      // over, so nothing around it moves.
      return (
        <div className={tileClassName} key={entry.path}>
          {glyph}
          {/* In the selected name's own pill, so the field sits where
                      the name did. */}
          <span
            className={cn(
              "flex max-w-full justify-center rounded-sm px-1.5 py-px text-xs leading-tight",
              SELECTED_ROW_CLASSNAME,
            )}
          >
            {/* As wide as the name and the hair the margins give back. */}
            {renderNameField(
              entry,
              "-mx-0.5 max-w-[calc(100%+--spacing(1))] text-center",
            )}
          </span>
        </div>
      );
    }
    return (
      <button
        aria-selected={isSelected}
        className={tileClassName}
        data-file-system-item={entry.path}
        draggable={draggable}
        key={entry.path}
        onClick={(event) => {
          rowGestures.click(entry, event, () => entries);
        }}
        // Right-clicking marks what the menu acts on without moving
        // the selection, the way the Finder does.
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
        ref={(element) => {
          if (element) {
            itemRefs.current.set(entry.path, element);
          } else {
            itemRefs.current.delete(entry.path);
          }
        }}
        role="option"
        tabIndex={entry.path === tabStopPath ? 0 : -1}
        type="button"
      >
        {glyph}
        <span
          className={cn(
            "max-w-full rounded-sm px-1.5 py-px text-center text-xs leading-tight break-words",
            isSelected ? SELECTED_ROW_CLASSNAME : "text-foreground",
          )}
          data-file-system-name=""
        >
          <TwoLineTruncate
            extension={entry.kind === "file"}
            {...(isBookmarked?.(entry)
              ? { lead: <BookmarkedMark className="size-3" /> }
              : {})}
            {...(isNotDownloaded(entry)
              ? {
                  trail: (
                    <NotDownloadedMark
                      className="size-3"
                      {...(download === undefined
                        ? {}
                        : { download: () => download(entry) })}
                    />
                  ),
                }
              : {})}
            text={shownName(entry)}
          />
        </span>
      </button>
    );
  };
  return (
    <InlineScrollArea2
      orientation="vertical"
      overlay={marqueeDrag.overlay}
      viewportClassName="p-3"
      viewportProps={{
        // A click past the tiles lets go of the selection, as in the Finder;
        // one with ⌘ or Shift held keeps it. One ending a dragged box is the
        // box's.
        onClick: (event) => {
          if (
            !marqueeDrag.claimClick() &&
            selectionModeOf(event) === null &&
            event.target instanceof HTMLElement &&
            !event.target.closest("[data-file-system-item], input")
          ) {
            onSelect(null);
          }
        },
        // A press past the tiles that drags draws a box, which starts from
        // nothing unless ⌘ or Shift is held.
        onPointerDown: (event) => {
          if (
            event.target instanceof HTMLElement &&
            !event.target.closest("[data-file-system-item], input")
          ) {
            marqueeDrag.start(event, {
              onBegin: () => {
                if (selectionModeOf(event) === null) onSelect(null);
              },
            });
          }
        },
      }}
      viewportRef={viewportRef}
    >
      {groupedLines && visibleLines ? (
        <div
          className="relative"
          ref={gridRef}
          style={{
            height: groupedLines.unitCount * ICON_UNIT - ICON_ROW_GAP,
          }}
        >
          <div
            aria-label="Files"
            className="absolute inset-0"
            data-file-system-listing=""
            role="listbox"
          >
            {visibleLines.map((line) =>
              "heading" in line ? (
                <div
                  aria-hidden
                  className={cn(
                    "absolute inset-x-0 flex items-end px-1 pb-2 text-sm font-semibold text-muted-foreground",
                    !line.isFirst && "border-t border-border/60",
                  )}
                  key={`heading:${line.heading}`}
                  style={{ height: ICON_UNIT, top: line.unit * ICON_UNIT }}
                >
                  <span className="truncate">{line.heading}</span>
                </div>
              ) : (
                <div
                  className="absolute inset-x-0 grid gap-x-1"
                  key={`row:${line.row[0]?.path ?? line.unit}`}
                  style={{
                    gridTemplateColumns:
                      "repeat(auto-fill, minmax(6.5rem, 1fr))",
                    top: line.unit * ICON_UNIT,
                  }}
                >
                  {line.row.map(renderTile)}
                </div>
              ),
            )}
          </div>
        </div>
      ) : (
        <div
          className="relative"
          ref={gridRef}
          // The scroll-height spacer needs the measured column count; until
          // then the absolutely positioned grid alone defines the scrollable
          // overflow, so the server-rendered frame doesn't flash an
          // oversized scroll range.
          style={{
            height:
              columnCount !== null && rowCount
                ? rowCount * ICON_ROW_STRIDE - ICON_ROW_GAP
                : undefined,
          }}
        >
          <div
            aria-label="Files"
            className="absolute inset-x-0 grid gap-x-1 gap-y-3"
            data-file-system-listing=""
            role="listbox"
            // The auto-fill expression produces the same column count the
            // ResizeObserver measures (the measurement exists only for the
            // windowing math), so the server-rendered first paint is already
            // a grid instead of flashing a single stacked column until the
            // first client measure.
            style={{
              gridTemplateColumns: "repeat(auto-fill, minmax(6.5rem, 1fr))",
              top: start * ICON_ROW_STRIDE,
            }}
          >
            {visibleEntries.map(renderTile)}
          </div>
        </div>
      )}
    </InlineScrollArea2>
  );
}
