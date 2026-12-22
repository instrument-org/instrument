import { useNaturalAspectRatio } from "@/client/components/extend/file-thumbnail";
import * as React from "react";

import type { FileEntry } from "./file-system-types";
import { pathParent } from "./file-system-paths";
import { fileKindLabel } from "./file-system-kinds";
import { formatByteSize } from "./file-system-format";
import { shownName } from "./file-system-index";
import { filePreviewUrls, FileVisual } from "./file-system-file-visual";
import type { FileSystemViewProps } from "./file-system-view";
import { useFocusWhenDrawn, useListingNav } from "./file-system-view-hooks";
import {
  COLUMN_WIDTH_DEFAULT,
  FileSystemColumn,
  fittingColumnWidth,
} from "./file-system-column";
import {
  FileSystemInformation,
  FileSystemSelectionStack,
} from "./file-system-information";
import {
  InlineScrollArea2,
  InlineScrollAreaContent,
} from "./file-system-scroll-area";

export function FileSystemColumnsView(props: FileSystemViewProps) {
  const {
    columnWidth: columnWidthProp,
    currentPath,
    draggable,
    dropColumnPath,
    grouping,
    index,
    isBookmarked,
    download,
    loadingFolders,
    menuTargetPath,
    moveFocusWithSelection,
    onColumnWidthChange,
    onFolderHover,
    onItemContextMenu,
    listingNavRef,
    marquee,
    onOpen,
    onSelect,
    path: standingIn,
    renamingPath,
    renderFileStage,
    renderNameField,
    renderUnreadable,
    rowGestures,
    selectedEntry,
    selectedPath,
    selection,
  } = props;
  const isSeveral = selection.size > 1;
  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const rowRefs = React.useRef(new Map<string, HTMLButtonElement>());
  // The selection highlight tracks every keypress; mounting the trailing
  // child column and the preview pane is deferred so holding an arrow key
  // doesn't pay that DOM churn per step.
  const deferredSelectedEntry = React.useDeferredValue(selectedEntry);
  const deferredSelectedPath = React.useDeferredValue(selectedPath);
  // The keyboard follows the selection, except while something outside holds
  // it and walks the folder from there. A row in a column that has not
  // mounted yet takes it once it exists.
  const focusRow = useFocusWhenDrawn(rowRefs, {
    enabled: moveFocusWithSelection,
    preventScroll: false,
  });
  // Several selected open nothing past the column they are in.
  const deferredIsSeveral = React.useDeferredValue(isSeveral);
  const columnPaths = React.useMemo(() => {
    const paths = [currentPath];
    // The trail goes as far as the selection opens, or with nothing selected
    // under the first column, or a selection no longer listed (moved or
    // deleted), to the folder the browser stands in.
    const targetFolder =
      !deferredSelectedPath?.startsWith(currentPath) ||
      deferredSelectedEntry === null
        ? standingIn.startsWith(currentPath)
          ? standingIn
          : currentPath
        : deferredSelectedEntry.kind === "folder" && !deferredIsSeveral
          ? deferredSelectedEntry.path
          : deferredSelectedEntry.parentPath;
    const relativePath = targetFolder.slice(currentPath.length);
    let walkedPath = currentPath;
    for (const segment of relativePath.split("/")) {
      if (!segment) continue;
      walkedPath = `${walkedPath}${segment}/`;
      paths.push(walkedPath);
    }
    return paths;
  }, [
    currentPath,
    deferredIsSeveral,
    deferredSelectedEntry,
    deferredSelectedPath,
    standingIn,
  ]);
  // Up and down walk the column the selection is in; left goes back to the
  // folder that column lists, right into the first of a selected folder.
  // Letters and ⌘A stay within that column, like the Finder's.
  // With nothing selected in them, the keys start in the first.
  const isInColumns =
    selectedEntry !== null && selectedPath?.startsWith(currentPath) === true;
  const activeColumn = isInColumns
    ? (index.children.get(selectedEntry.parentPath) ?? [])
    : (index.children.get(currentPath) ?? []);
  useListingNav(listingNavRef, {
    move: (direction) => {
      if (!isInColumns) {
        const first = activeColumn[0];
        return first ? { entry: first, order: null } : false;
      }
      if (direction === "up" || direction === "down") {
        const at = activeColumn.findIndex(
          (sibling) => sibling.path === selectedEntry.path,
        );
        const next = activeColumn[at + (direction === "up" ? -1 : 1)];
        return next ? { entry: next, order: activeColumn } : false;
      }
      const next =
        direction === "left"
          ? selectedEntry.parentPath === currentPath
            ? undefined
            : index.folders.get(selectedEntry.parentPath)
          : selectedEntry.kind === "folder"
            ? index.children.get(selectedEntry.path)?.[0]
            : undefined;
      return next ? { entry: next, order: null } : false;
    },
    reveal: (entry) => {
      focusRow(entry.path);
    },
    rows: activeColumn,
  });
  // Roving tabindex: all columns together form a single tab stop (the
  // selected row when its column is mounted, else the first row), so
  // Shift+Tab returns to the toolbar like in the table.
  const tabStopPath = React.useMemo(() => {
    if (selectedPath) {
      for (const columnPath of columnPaths) {
        if (
          index.children
            .get(columnPath)
            ?.some((entry) => entry.path === selectedPath)
        ) {
          return selectedPath;
        }
      }
    }
    return index.children.get(columnPaths[0] ?? "")?.[0]?.path ?? null;
  }, [columnPaths, index, selectedPath]);
  // The first folder in the trail that cannot be listed stands in its
  // column's place, and nothing past it can be open. The first column is the
  // folder on screen, which the browser stands in for as a whole.
  const unreadableAt = columnPaths.findIndex(
    (columnPath, columnIndex) =>
      columnIndex > 0 &&
      (renderUnreadable?.(columnPath, "pane") ?? null) !== null,
  );
  const unreadableColumnPath =
    unreadableAt === -1 ? undefined : columnPaths[unreadableAt];
  const listedColumnPaths =
    unreadableAt === -1 ? columnPaths : columnPaths.slice(0, unreadableAt);
  const selectedFile =
    deferredSelectedEntry?.kind === "file" && !deferredIsSeveral
      ? (deferredSelectedEntry as FileEntry)
      : null;
  const selectedFileSize = selectedFile
    ? formatByteSize(selectedFile.size)
    : null;
  const selectedFileStage =
    selectedFile && renderFileStage
      ? renderFileStage(selectedFile, { playable: true })
      : null;
  // A picture drawn in its own shape: the stage's width follows it, so a
  // landscape photo takes the pane's width where a page takes a page's.
  const selectedFileAspectRatio =
    useNaturalAspectRatio(
      selectedFile ? filePreviewUrls(selectedFile)[0] : undefined,
    ) ?? 0.78;
  // Widths go the way the Finder's do. The first column opens at the width
  // kept, and each one after it at the width of the column it opened from. A
  // drag sets that column alone, until it closes; only a drag with Option
  // held sets them all, and is kept.
  const [internalColumnWidth, setInternalColumnWidth] =
    React.useState(COLUMN_WIDTH_DEFAULT);
  const keptColumnWidth = columnWidthProp ?? internalColumnWidth;
  const [storedColumns, setOpenColumns] = React.useState<
    ReadonlyArray<{ path: string; width: number }>
  >([]);
  let openColumns = storedColumns;
  if (
    openColumns.length !== columnPaths.length ||
    openColumns.some((column, at) => column.path !== columnPaths[at])
  ) {
    let width = keptColumnWidth;
    openColumns = columnPaths.map((path) => {
      width =
        storedColumns.find((column) => column.path === path)?.width ?? width;
      return { path, width };
    });
    setOpenColumns(openColumns);
  }
  // Read by the fit below, so a change of columns leaves it the same function
  // and the memoized columns alone.
  const columnPathsRef = React.useRef(columnPaths);
  React.useLayoutEffect(() => {
    columnPathsRef.current = columnPaths;
  }, [columnPaths]);
  React.useEffect(() => {
    const container = scrollContainerRef.current;
    if (container) container.scrollLeft = container.scrollWidth;
  }, [columnPaths.length, deferredSelectedPath]);
  // A pane made narrower or wider keeps the end of the trail in view, unless
  // the person scrolled back from it.
  const isAtEndRef = React.useRef(true);
  const paneWidthRef = React.useRef(0);
  React.useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (container.clientWidth === paneWidthRef.current) return;
      paneWidthRef.current = container.clientWidth;
      if (isAtEndRef.current) container.scrollLeft = container.scrollWidth;
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);
  // After the last hook, where the compiler can keep them the same functions.
  const resizeColumn = (path: string, width: number, isForAll: boolean) => {
    setOpenColumns((columns) =>
      columns.map((column) =>
        isForAll || column.path === path ? { ...column, width } : column,
      ),
    );
    if (isForAll) {
      setInternalColumnWidth(width);
      onColumnWidthChange?.(width);
    }
  };
  const fitColumn = (columnPath: string, isForAll: boolean) => {
    const drawnName = scrollContainerRef.current?.querySelector(
      "[data-file-system-name]",
    );
    if (!drawnName) return;
    for (const path of isForAll ? columnPathsRef.current : [columnPath]) {
      const entries = index.children.get(path) ?? [];
      if (entries.length === 0) continue;
      const width = fittingColumnWidth(entries, drawnName, {
        index,
        ...(isBookmarked === undefined ? {} : { isBookmarked }),
      });
      resizeColumn(path, width, false);
    }
  };
  return (
    // The container a column's width is capped to.
    <div className="@container size-full">
      <div className="h-full">
        <InlineScrollArea2
          orientation="horizontal"
          viewportClassName="overscroll-x-contain"
          viewportProps={{
            disableImplicitContentElement: true,
            onScroll: ({ currentTarget, target }) => {
              // A column's own scroll bubbles here, and one read while the
              // pane is changing width says nothing of where the person is.
              if (
                target !== currentTarget ||
                currentTarget.clientWidth !== paneWidthRef.current
              ) {
                return;
              }
              isAtEndRef.current =
                currentTarget.scrollLeft + currentTarget.clientWidth >=
                currentTarget.scrollWidth - 1;
            },
          }}
          viewportRef={scrollContainerRef}
        >
          {/* The Content part's ResizeObserver tells the scroll area when the
            trail shrinks (deselect, shallower selection) so the horizontal
            scrollbar hides; the viewport alone only observes its own box.
            Content's built-in inline style is `display: table`, and a
            percentage height inside a table box is a minimum rather than a
            bound: each column would grow to its rows and the viewport, which
            only scrolls sideways, would clip them so nothing answered the
            wheel. The inline flex display holds the columns to the viewport's
            height; the inline min-width keeps the full-width floor. */}
          <InlineScrollAreaContent
            className="flex h-full w-max"
            data-file-system-listing=""
            style={{ display: "flex", minWidth: "100%" }}
          >
            {listedColumnPaths.map((columnPath, columnIndex) => (
              <FileSystemColumn
                draggable={draggable}
                grouping={grouping}
                entries={index.children.get(columnPath) ?? []}
                isDropTarget={dropColumnPath === columnPath}
                index={index}
                {...(isBookmarked === undefined ? {} : { isBookmarked })}
                {...(download === undefined ? {} : { download })}
                isLoading={loadingFolders.has(columnPath)}
                key={columnPath || "(root)"}
                menuTargetChildPath={
                  menuTargetPath && pathParent(menuTargetPath) === columnPath
                    ? menuTargetPath
                    : null
                }
                onFolderHover={onFolderHover}
                onItemContextMenu={onItemContextMenu}
                onFit={fitColumn}
                onOpen={onOpen}
                onResize={resizeColumn}
                onSelect={onSelect}
                ownFolder={
                  columnIndex === 0
                    ? null
                    : (index.folders.get(columnPath) ?? null)
                }
                path={columnPath}
                // Scalar per-column props so the memoized column only
                // re-renders when its own rows change — a selection deeper in
                // the trail leaves ancestor columns untouched.
                renamingChildPath={
                  renamingPath && pathParent(renamingPath) === columnPath
                    ? renamingPath
                    : null
                }
                marquee={marquee}
                renderNameField={renderNameField}
                rowGestures={rowGestures}
                rowRefs={rowRefs}
                selectedChildPath={
                  selectedPath && pathParent(selectedPath) === columnPath
                    ? selectedPath
                    : null
                }
                selection={
                  selectedPath && pathParent(selectedPath) === columnPath
                    ? selection
                    : null
                }
                tabStopChildPath={
                  tabStopPath && pathParent(tabStopPath) === columnPath
                    ? tabStopPath
                    : null
                }
                trailChildPath={columnPaths[columnIndex + 1] ?? null}
                width={openColumns[columnIndex]?.width ?? keptColumnWidth}
              />
            ))}
            {unreadableColumnPath !== undefined ? (
              <div className="min-w-72 flex-1 contain-inline-size">
                {renderUnreadable?.(unreadableColumnPath, "pane")}
              </div>
            ) : selectedFile ? (
              <InlineScrollArea2
                className="min-w-40 flex-1 contain-inline-size"
                orientation="vertical"
                viewportClassName="flex justify-center p-4"
              >
                <div className="mx-auto flex w-full max-w-xl flex-col items-stretch gap-3">
                  {/* Width derives from the aspect ratio so the thumbnail grows
                with the pane up to a 24rem height cap; past that the whole
                column stands centered, top-aligned, as the Finder's does.
                Double-clicking it opens the file, as double-clicking its row
                does. Dragging it drags the file out, as its row does. */}
                  <div
                    className="mx-auto w-full shrink-0"
                    data-file-system-item={selectedFile.path}
                    draggable={draggable}
                    onDoubleClick={() => onOpen(selectedFile)}
                    onDragStart={(event) => {
                      // A video playing here keeps the pointer for its own
                      // controls: scrubbing never drags the file out.
                      if (
                        event.currentTarget.querySelector(
                          "[data-stage-playing]",
                        )
                      ) {
                        event.preventDefault();
                        event.stopPropagation();
                      }
                    }}
                    style={{
                      maxWidth: `min(100%, ${(selectedFile.previewAspectRatio ?? selectedFileAspectRatio) * 24}rem)`,
                    }}
                  >
                    {selectedFileStage ?? (
                      <FileVisual
                        className="w-full"
                        file={selectedFile}
                        pageable
                        previewAspectRatio={0.78}
                      />
                    )}
                  </div>
                  <div className="text-center">
                    <div className="text-sm font-semibold break-words">
                      {shownName(selectedFile)}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {fileKindLabel(selectedFile)}
                      {selectedFileSize ? ` - ${selectedFileSize}` : null}
                    </div>
                  </div>
                  <FileSystemInformation entry={selectedFile} index={index} />
                </div>
              </InlineScrollArea2>
            ) : deferredIsSeveral ? (
              <FileSystemSelectionStack
                draggable={draggable}
                entries={[...selection].flatMap((path) => {
                  const entry =
                    index.files.get(path) ?? index.folders.get(path);
                  return entry ? [entry] : [];
                })}
                renderFileStage={renderFileStage}
              />
            ) : null}
          </InlineScrollAreaContent>
        </InlineScrollArea2>
      </div>
    </div>
  );
}
