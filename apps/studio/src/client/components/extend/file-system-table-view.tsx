import { MiddleTruncate } from "@/client/components/middle-truncate";
import { joinedRowClassName, rowJoins } from "@/client/lib/joined-rows";
import { cn, osConventions } from "@/client/lib/utils";
import { ChevronRight } from "lucide-react";
import * as React from "react";
import { runHits } from "./file-system-marquee";

import type { FileSystemEntry, FolderEntry } from "./file-system-types";
import { shownName } from "./file-system-index";
import { FileSystemRowGlyph } from "./file-system-row-glyph";
import {
  BookmarkedMark,
  NotDownloadedMark,
  isNotDownloaded,
  type FileSystemViewProps,
  isMacContextClick,
  MENU_TARGET_CLASSNAME,
  SELECTED_ROW_CLASSNAME,
  SELECTED_ROW_SECONDARY_CLASSNAME,
  selectionModeOf,
} from "./file-system-view";
import {
  scrollIndexIntoView,
  useFocusWhenDrawn,
  useListingNav,
  useMarquee,
  useSlowLoads,
  useVirtualWindow,
} from "./file-system-view-hooks";
import { FileSystemEmptyState } from "./file-system-empty-state";
import {
  FileSystemListHeader,
  FOLDER_COLUMN,
  LIST_COLUMNS,
  LIST_EDGE_PADDING,
  LIST_INDENT,
  LIST_NAME_MIN_WIDTH,
  LIST_ROW_HEIGHT,
  LIST_STRIPES,
  listCellText,
} from "./file-system-list-columns";
import { InlineScrollArea2 } from "./file-system-scroll-area";

/**
 * The Finder's list: a row per item, folders opening in place under a
 * disclosure chevron in the margin, so every icon at one depth lines up
 * whether or not it is a folder. The chevron only opens and closes; the row
 * is what selects, and a double-click is what goes into a folder. Rows are
 * in the active sort with folders among the files, the way the Finder keeps
 * them, and only those in view are drawn.
 */
export function FileSystemTableView({
  currentPath,
  draggable,
  enabledListColumns,
  grouping,
  index,
  isBookmarked,
  download,
  listColumnWidths,
  loadingFolders,
  marquee,
  menuTargetPath,
  moveFocusWithSelection,
  onExpandFolder,
  onListedCount,
  onFolderHover,
  onItemContextMenu,
  onListColumnsChange,
  listingNavRef,
  onListColumnWidthsChange,
  onOpen,
  onSelect,
  onSelectEntries,
  onSortColumnClick,
  renamingPath,
  renderNameField,
  renderUnreadable,
  rowGestures,
  isSearching,
  searchPlaces,
  selectedPath,
  selection,
  sort,
  treeExpansion,
  openFolders,
  onOpenFolderChange,
}: FileSystemViewProps) {
  const viewportRef = React.useRef<HTMLDivElement | null>(null);
  const rowRefs = React.useRef(new Map<string, HTMLDivElement>());
  const focusRow = useFocusWhenDrawn(rowRefs, {
    enabled: moveFocusWithSelection,
    preventScroll: true,
  });
  // The folders left open here, kept by the browser per folder so walking
  // away and back, or to another layout and back, finds them open again.
  const [ownExpanded, setExpanded] = React.useState<ReadonlySet<string>>(
    () => new Set(treeExpansion.get(currentPath) ?? []),
  );
  const expanded = openFolders ?? ownExpanded;
  const setExpandedFolders = (next: ReadonlySet<string>) => {
    setExpanded(next);
    treeExpansion.set(currentPath, [...next]);
  };
  // A search lists its matches flat, from wherever they are, so no folder
  // opens in place while it is on.
  const isFlat = isSearching;
  // The rows on screen, in order. A folder opened whose contents are still
  // being read shows nothing under it at first, as the Finder's does, so a
  // quick read (or an empty folder) moves no row; only a read slow enough to
  // be seen waiting holds a placeholder row for them.
  const slowFolders = useSlowLoads(loadingFolders);
  // Grouped, the folder's own rows stand under a heading for each group
  // after the first, two rows tall with the name in the lower one, the way
  // the Finder spaces them; the first group's name is in the header. A
  // folder of one group has no headings at all. What a folder opened in
  // place holds goes with the folder, in its group.
  const topGroups = grouping
    ? new Set(
        (index.children.get(currentPath) ?? []).map(
          (entry) => grouping(entry).label,
        ),
      )
    : null;
  const isGrouped = topGroups !== null && topGroups.size > 1;
  const rows = React.useMemo(() => {
    const visibleRows: Array<
      | { depth: number; entry: FileSystemEntry; group?: string }
      | { depth: number; entry: null; group: string; heading: "gap" | "name" }
      | { depth: number; entry: null; loadingPath: string }
      | { depth: number; entry: null; note: React.ReactNode; notePath: string }
    > = [];
    let lastGroup: null | string = null;
    const walk = (folderPath: string, depth: number) => {
      for (const entry of index.children.get(folderPath) ?? []) {
        const group =
          depth === 0 && grouping ? grouping(entry).label : undefined;
        if (group !== undefined) {
          if (isGrouped && lastGroup !== null && group !== lastGroup) {
            visibleRows.push({ depth, entry: null, group, heading: "gap" });
            visibleRows.push({ depth, entry: null, group, heading: "name" });
          }
          lastGroup = group;
        }
        visibleRows.push({ depth, entry, ...(group ? { group } : {}) });
        if (entry.kind === "folder" && !isFlat && expanded.has(entry.path)) {
          // A folder that cannot be listed says so in a line of its own,
          // where its contents would be.
          const note = index.children.get(entry.path)?.length
            ? null
            : (renderUnreadable?.(entry.path, "inline") ?? null);
          if (note !== null) {
            visibleRows.push({
              depth: depth + 1,
              entry: null,
              note,
              notePath: entry.path,
            });
          } else if (
            slowFolders.has(entry.path) &&
            !index.children.get(entry.path)?.length
          ) {
            visibleRows.push({
              depth: depth + 1,
              entry: null,
              loadingPath: entry.path,
            });
          } else {
            walk(entry.path, depth + 1);
          }
        }
      }
    };
    walk(currentPath, 0);
    return visibleRows;
  }, [
    currentPath,
    expanded,
    grouping,
    index,
    isFlat,
    isGrouped,
    renderUnreadable,
    slowFolders,
  ]);
  // The row at the top of the list, whose group the Name column's header
  // names while the rows are grouped.
  const [topRow, setTopRow] = React.useState(0);
  const groupAtTop = (() => {
    if (!grouping) return undefined;
    for (let at = Math.min(topRow, rows.length - 1); at >= 0; at -= 1) {
      const row = rows[at];
      if (row && "group" in row && row.group !== undefined) return row.group;
    }
    return undefined;
  })();
  // The rows that are items, which is what the keyboard walks.
  const entryRows = rows.filter(
    (row): row is { depth: number; entry: FileSystemEntry } =>
      row.entry !== null,
  );
  const rowEntries = entryRows.map((row) => row.entry);
  React.useEffect(() => {
    onListedCount(rowEntries.length);
  }, [onListedCount, rowEntries.length]);
  // A folder drawn open that was opened somewhere else (another window,
  // another folder walked through) has its contents read as it is drawn.
  const unreadOpen = rowEntries
    .filter(
      (entry) =>
        entry.kind === "folder" &&
        !isFlat &&
        expanded.has(entry.path) &&
        !index.children.get(entry.path)?.length,
    )
    .map((entry) => entry.path)
    .join("\n");
  React.useEffect(() => {
    for (const path of unreadOpen.split("\n").filter(Boolean)) {
      onExpandFolder(path);
    }
  }, [onExpandFolder, unreadOpen]);
  const toggleFolder = (folder: FolderEntry, open: boolean) => {
    if (open === expanded.has(folder.path)) return;
    const next = new Set(expanded);
    onOpenFolderChange?.(folder.path, open);
    if (open) {
      next.add(folder.path);
      onExpandFolder(folder.path);
    } else {
      next.delete(folder.path);
      // A selection closed out of sight is let go of rather than kept where
      // nothing shows it.
      const isInside = (path: string) =>
        path.startsWith(folder.path) && path !== folder.path;
      if ([...selection].some(isInside)) {
        onSelectEntries(
          rowEntries.filter(
            (entry) => selection.has(entry.path) && !isInside(entry.path),
          ),
        );
      }
    }
    setExpandedFolders(next);
  };
  // Measured so the columns that do not fit leave rather than crowding the
  // names out.
  const [width, setWidth] = React.useState<null | number>(null);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  React.useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) =>
      setWidth(entries[0]?.contentRect.width ?? null),
    );
    setWidth(root.clientWidth);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  const columns = (() => {
    const shown = [
      ...(isFlat ? [FOLDER_COLUMN] : []),
      ...LIST_COLUMNS.filter((column) =>
        enabledListColumns.includes(column.key),
      ),
    ].map((column) => ({
      ...column,
      width: listColumnWidths[column.key] ?? column.width,
    }));
    if (width === null) return shown;
    let room = width - LIST_EDGE_PADDING - LIST_NAME_MIN_WIDTH;
    return shown.filter((column) => {
      room -= column.width;
      return room >= 0;
    });
  })();
  const { end, start } = useVirtualWindow({
    count: rows.length,
    itemStride: LIST_ROW_HEIGHT,
    overscan: 12,
    viewportRef,
  });
  // A drag up or down the list takes the run of rows it passes, those in
  // folders opened in place included.
  const rowsRef = React.useRef<HTMLDivElement | null>(null);
  const marqueeDrag = useMarquee({
    containerRef: rowsRef,
    hitTest: (_, { from, to }) =>
      runHits({
        count: rows.length,
        from: from.y,
        stride: LIST_ROW_HEIGHT,
        to: to.y,
      }).flatMap((at) => {
        const entry = rows[at]?.entry;
        return entry ? [entry.path] : [];
      }),
    marquee,
    shape: "run",
    viewportRef,
  });
  // A press that began a run on a row's own blank space, which is the run's
  // and not a drag of the row out of the window.
  const runFromRowRef = React.useRef(false);
  const selectedRowIndex = rows.findIndex(
    (row) => row.entry?.path === selectedPath,
  );
  const selectedEntryIndex = entryRows.findIndex(
    (row) => row.entry.path === selectedPath,
  );
  // Keyboard moves can land on a row outside the drawn window; bring it into
  // view so it mounts and can take the keyboard. Only when the selection
  // moves: a folder opened or closed above a selection scrolled out of view
  // shifts its row, and following it would pull the list out from under the
  // pointer that opened the folder.
  const scrolledToRef = React.useRef<null | string>(null);
  React.useLayoutEffect(() => {
    if (scrolledToRef.current === selectedPath) return;
    // A selection whose row is not listed yet, as one the browser opened on
    // before its folder was read, is scrolled to once the row arrives.
    if (selectedRowIndex === -1) return;
    scrolledToRef.current = selectedPath;
    scrollIndexIntoView({
      index: selectedRowIndex,
      itemSize: LIST_ROW_HEIGHT,
      itemStride: LIST_ROW_HEIGHT,
      viewport: viewportRef.current,
    });
  }, [selectedPath, selectedRowIndex]);
  // Up and down walk the rows as drawn; right opens a folder in place and
  // left closes it, or goes to the folder holding the row.
  useListingNav(listingNavRef, {
    move: (direction) => {
      const selectedRow = entryRows[selectedEntryIndex];
      const first = entryRows[0]?.entry;
      if (!selectedRow) {
        const arrival =
          direction === "up" && osConventions().files.macSelection
            ? entryRows.at(-1)?.entry
            : first;
        return arrival ? { entry: arrival, order: null } : true;
      }
      if (direction === "up" || direction === "down") {
        const next =
          entryRows[selectedEntryIndex + (direction === "up" ? -1 : 1)]?.entry;
        return next ? { entry: next, order: rowEntries } : true;
      }
      const { depth, entry } = selectedRow;
      if (direction === "right") {
        if (entry.kind === "folder" && !isFlat) toggleFolder(entry, true);
        return true;
      }
      if (entry.kind === "folder" && expanded.has(entry.path) && !isFlat) {
        toggleFolder(entry, false);
        return true;
      }
      const parent = depth > 0 ? index.folders.get(entry.parentPath) : null;
      return parent ? { entry: parent, order: null } : true;
    },
    reveal: (entry) => {
      focusRow(entry.path);
    },
    rows: rowEntries,
  });
  // The rows' single tab stop: the selected row when it is drawn, else the
  // first drawn one.
  const tabStopPath =
    selectedRowIndex >= start && selectedRowIndex < end
      ? selectedPath
      : (rows.slice(start, end).find((row) => row.entry)?.entry?.path ?? null);
  return (
    <div className="size-full" ref={rootRef}>
      <div className="flex h-full flex-col">
        <FileSystemListHeader
          columns={columns}
          enabledColumns={enabledListColumns}
          onColumnsChange={onListColumnsChange}
          onColumnWidthsChange={(widths) => {
            onListColumnWidthsChange({ ...listColumnWidths, ...widths });
          }}
          {...(groupAtTop === undefined ? {} : { nameLabel: groupAtTop })}
          onSortColumnClick={onSortColumnClick}
          sort={sort}
        />
        {rows.length === 0 ? (
          <FileSystemEmptyState label="This folder is empty" />
        ) : (
          <InlineScrollArea2
            className="min-h-0 flex-1"
            orientation="vertical"
            overlay={marqueeDrag.overlay}
            viewportProps={{
              "aria-label": "Files",
              // A press past the last row lets go of the selection, as in the
              // Finder; one with ⌘ or Shift held keeps it. Dragged up, it
              // selects the run of rows from the last to the pointer.
              onPointerDown: (event) => {
                if (
                  event.button !== 0 ||
                  !(event.target instanceof HTMLElement) ||
                  event.target.closest('[role="option"]')
                ) {
                  return;
                }
                const isPlain = selectionModeOf(event) === null;
                if (isPlain) onSelect(null);
                marqueeDrag.start(event);
              },
              onScroll: (event) => {
                setTopRow(
                  Math.floor(event.currentTarget.scrollTop / LIST_ROW_HEIGHT),
                );
              },
              role: "listbox",
            }}
            viewportRef={viewportRef}
          >
            <div
              className="relative min-h-full"
              ref={rowsRef}
              // One empty stripe past the last row, so a folder too long for
              // the window still has somewhere to press that lets go.
              style={{
                ...LIST_STRIPES,
                height: (rows.length + 1) * LIST_ROW_HEIGHT,
              }}
            >
              <div
                className="absolute inset-x-0 flex flex-col"
                data-file-system-listing=""
                style={{ top: start * LIST_ROW_HEIGHT }}
              >
                {rows.slice(start, end).map((row, drawnAt) => {
                  const { depth, entry } = row;
                  if (entry === null && "heading" in row) {
                    // Over the stripes, and the name in line with the rows'
                    // names rather than their icons.
                    return (
                      <div
                        aria-hidden
                        className="flex h-6 shrink-0 items-end bg-background pr-3 pb-0.5 pl-12.5 text-xs font-semibold text-muted-foreground"
                        key={`heading:${row.heading}:${row.group}`}
                      >
                        {row.heading === "name" ? (
                          <span className="truncate">{row.group}</span>
                        ) : null}
                      </div>
                    );
                  }
                  if (entry === null && "note" in row) {
                    return (
                      <div
                        className="mx-1.5 flex h-6 shrink-0 items-center px-1.5 text-xs text-muted-foreground"
                        key={`note:${row.notePath}`}
                        style={{ paddingLeft: depth * LIST_INDENT + 4 }}
                      >
                        <span className="ml-4.5 truncate">{row.note}</span>
                      </div>
                    );
                  }
                  if (entry === null) {
                    return (
                      <div
                        aria-hidden
                        className="mx-1.5 flex h-6 shrink-0 items-center px-1.5"
                        key={`loading:${"loadingPath" in row ? row.loadingPath : ""}`}
                        style={{ paddingLeft: depth * LIST_INDENT + 4 }}
                      >
                        <span className="ml-4.5 h-2.5 w-32 animate-pulse rounded-full bg-foreground/10 motion-reduce:animate-none" />
                      </div>
                    );
                  }
                  const isSelected = selection.has(entry.path);
                  const isExpanded =
                    entry.kind === "folder" &&
                    !isFlat &&
                    expanded.has(entry.path);
                  const isRenaming = entry.path === renamingPath;
                  return (
                    <div
                      aria-expanded={
                        entry.kind === "folder" ? isExpanded : undefined
                      }
                      aria-selected={isSelected}
                      className={cn(
                        "relative mx-1.5 flex h-6 shrink-0 items-center rounded-md pr-1.5 pl-1 text-sm outline-none [--row-join-inset:0.375rem]",
                        isSelected && SELECTED_ROW_CLASSNAME,
                        // A run of selected rows is one block; a heading or
                        // a note between two keeps them apart.
                        joinedRowClassName(
                          rowJoins(
                            rows,
                            start + drawnAt,
                            (each) =>
                              each.entry !== null &&
                              selection.has(each.entry.path),
                          ),
                        ),
                        entry.path === menuTargetPath && MENU_TARGET_CLASSNAME,
                      )}
                      data-file-system-item={entry.path}
                      draggable={draggable && !isRenaming}
                      key={entry.path}
                      onClick={(event) => {
                        if (marqueeDrag.claimClick()) return;
                        rowGestures.click(entry, event, () => rowEntries);
                      }}
                      onContextMenu={(event) => {
                        onItemContextMenu?.(entry, event);
                      }}
                      onDoubleClick={() => {
                        rowGestures.doubleClick();
                        onOpen(entry);
                      }}
                      onPointerEnter={() => {
                        if (entry.kind === "folder")
                          onFolderHover?.(entry.path);
                      }}
                      // Pulled by its blank space (past its name, in its
                      // other columns), the row starts a run up or down the
                      // list, as the Finder's does; by its icon or its name,
                      // it drags out of the window.
                      onDragStart={(event) => {
                        if (runFromRowRef.current) {
                          event.preventDefault();
                          event.stopPropagation();
                        }
                      }}
                      onPointerDown={(event) => {
                        runFromRowRef.current =
                          !isRenaming &&
                          event.button === 0 &&
                          event.pointerType === "mouse" &&
                          !isMacContextClick(event) &&
                          event.target instanceof Element &&
                          !event.target.closest(
                            "[data-file-system-name-text], [data-file-system-glyph], input",
                          );
                        if (runFromRowRef.current) {
                          // Selected on the way down, as a press on its
                          // name is; a run that begins starts over from
                          // nothing.
                          if (!isSelected && selectionModeOf(event) === null) {
                            onSelect(entry);
                          }
                          marqueeDrag.start(event, {
                            onBegin: () => {
                              if (selectionModeOf(event) === null) {
                                onSelect(null);
                              }
                            },
                          });
                          return;
                        }
                        rowGestures.press(entry, event, () => rowEntries);
                      }}
                      ref={(element) => {
                        if (element) {
                          rowRefs.current.set(entry.path, element);
                        } else {
                          rowRefs.current.delete(entry.path);
                        }
                      }}
                      role="option"
                      tabIndex={entry.path === tabStopPath ? 0 : -1}
                    >
                      <div
                        className="flex min-w-0 flex-1 items-center"
                        style={{ paddingLeft: depth * LIST_INDENT }}
                      >
                        <span
                          aria-hidden
                          className="flex h-6 w-3.5 shrink-0 items-center justify-center"
                          // The chevron opens and closes the folder and does
                          // nothing else: the press never reaches the row, so
                          // the selection stays where it was.
                          onClick={(event) => {
                            if (entry.kind !== "folder" || isFlat) return;
                            event.stopPropagation();
                            toggleFolder(entry, !isExpanded);
                          }}
                          onDoubleClick={(event) => {
                            if (entry.kind === "folder")
                              event.stopPropagation();
                          }}
                          onPointerDown={(event) => {
                            if (entry.kind !== "folder") return;
                            event.stopPropagation();
                            event.preventDefault();
                          }}
                        >
                          {entry.kind === "folder" && !isFlat ? (
                            <ChevronRight
                              className={cn(
                                "size-3.5 transition-transform duration-100 motion-reduce:transition-none",
                                isExpanded && "rotate-90",
                                isSelected
                                  ? SELECTED_ROW_SECONDARY_CLASSNAME
                                  : "text-muted-foreground",
                              )}
                              strokeWidth={2.5}
                            />
                          ) : null}
                        </span>
                        <span
                          className="ml-1 flex size-4 shrink-0 items-center justify-center"
                          data-file-system-glyph=""
                        >
                          <FileSystemRowGlyph entry={entry} />
                        </span>
                        {isRenaming ? (
                          renderNameField(entry, "-mr-0.5 ml-1 h-5")
                        ) : (
                          <span
                            className="ml-1.5 flex min-w-0 flex-1"
                            data-file-system-name=""
                          >
                            {isBookmarked?.(entry) && (
                              <BookmarkedMark className="mr-1 size-3 self-center" />
                            )}
                            <span
                              className="flex min-w-0"
                              data-file-system-name-text=""
                            >
                              <MiddleTruncate
                                extension={entry.kind === "file"}
                                text={shownName(entry)}
                              />
                            </span>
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
                      </div>
                      {columns.map((column) => (
                        <span
                          className={cn(
                            "shrink-0 truncate px-2 text-xs tabular-nums",
                            column.align === "end" && "text-right",
                            isSelected
                              ? SELECTED_ROW_SECONDARY_CLASSNAME
                              : "text-muted-foreground",
                          )}
                          key={column.key}
                          style={{ width: column.width }}
                        >
                          {listCellText(entry, column.key, {
                            currentPath,
                            places: searchPlaces,
                          })}
                        </span>
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
          </InlineScrollArea2>
        )}
      </div>
    </div>
  );
}
