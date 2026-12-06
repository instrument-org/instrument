import { ResizeHandle } from "@/client/components/resize-handle";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import { cn } from "@/client/lib/utils";
import * as React from "react";

import type {
  FileSystemEntry,
  FileSystemListColumn,
  FileSystemSortKey,
  FileSystemSortState,
  SearchPlace,
} from "./file-system-types";
import { entryKindLabel } from "./file-system-kinds";
import { formatByteSize, formatListDate } from "./file-system-format";
import { ArrowDown01Glyph, ArrowUp01Glyph } from "./file-system-icons";

// List geometry (px at the default 16px root font size).
export const LIST_ROW_HEIGHT = 24; // h-6
// How far a folder's contents sit in from the folder, per level.
export const LIST_INDENT = 16;
// The Name column's floor: past it the other columns leave, last first,
// rather than squeezing the names out.
export const LIST_NAME_MIN_WIDTH = 200;
// Room kept clear on the right for the overlaid scrollbar.
export const LIST_EDGE_PADDING = 24;
// How narrow and how wide a column beside Name can be dragged.
const LIST_COLUMN_WIDTH_MIN = 64;
const LIST_COLUMN_WIDTH_MAX = 480;
export const LIST_COLUMNS: Array<{
  align: "end" | "start";
  key: FileSystemListColumn;
  label: string;
  /** In px, as the Name column's floor is. */
  width: number;
}> = [
  {
    align: "start",
    key: "updatedAt",
    label: "Date Modified",
    width: 176,
  },
  {
    align: "start",
    key: "createdAt",
    label: "Date Created",
    width: 176,
  },
  {
    align: "end",
    key: "size",
    label: "Size",
    width: 88,
  },
  {
    align: "start",
    key: "kind",
    label: "Kind",
    width: 136,
  },
];
// The folder each match of a search is in, from the folder searched. Not
// offered in the header's menu, since it says nothing outside a search.
export const FOLDER_COLUMN: (typeof LIST_COLUMNS)[number] = {
  align: "start",
  key: "folder",
  label: "Folder",
  width: 176,
};
export const DEFAULT_LIST_COLUMNS: FileSystemListColumn[] = [
  "updatedAt",
  "size",
  "kind",
];
// Alternate rows tinted, the way the Finder's list is, drawn as the
// background of the rows' whole height so the stripes run on past the last
// row and never move while the rows above them are swapped in and out.
export const LIST_STRIPES: React.CSSProperties = {
  backgroundImage: `linear-gradient(to bottom, transparent ${LIST_ROW_HEIGHT}px, color-mix(in oklab, var(--color-foreground) 3.5%, transparent) ${LIST_ROW_HEIGHT}px)`,
  backgroundSize: `100% ${LIST_ROW_HEIGHT * 2}px`,
};
export function listCellText(
  entry: FileSystemEntry,
  column: FileSystemListColumn,
  {
    currentPath = "",
    places = [],
  }: {
    currentPath?: string;
    places?: readonly SearchPlace[] | undefined;
  } = {},
) {
  switch (column) {
    case "createdAt": {
      return formatListDate(entry.createdAt);
    }
    case "folder": {
      // A place the sidebar names is said by that name, the rest of the way
      // after it; the folder searched itself is no folder below it.
      const place = places
        .filter((each) => entry.parentPath.startsWith(each.path))
        .toSorted((a, b) => b.path.length - a.path.length)[0];
      return place
        ? `${place.name}/${entry.parentPath.slice(place.path.length)}`.replace(
            /\/$/,
            "",
          )
        : entry.parentPath.slice(currentPath.length).replace(/\/$/, "") || "--";
    }
    case "kind": {
      return entryKindLabel(entry);
    }
    case "size": {
      // A folder's size is not known without walking it, so the Finder
      // leaves the cell empty-handed rather than guessing.
      return entry.kind === "file"
        ? (formatByteSize(entry.size) ?? "--")
        : "--";
    }
    case "updatedAt": {
      return formatListDate(entry.updatedAt);
    }
  }
}
// One sortable column header for the table; the active column shows the
// direction chevron on its right.
function FileSystemListColumnHeader({
  align = "start",
  className,
  label,
  onClick,
  sort,
  sortKey,
  width,
}: {
  align?: "end" | "start";
  className?: string;
  label: string;
  onClick: (key: FileSystemSortKey) => void;
  sort: FileSystemSortState;
  sortKey: FileSystemSortKey;
  width?: number;
}) {
  const isActive = sort.key === sortKey;
  return (
    <button
      className={cn(
        "flex h-full min-w-0 items-center gap-0.5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        align === "end" && "flex-row-reverse",
        isActive && "text-foreground",
        className,
      )}
      onClick={() => onClick(sortKey)}
      style={width === undefined ? undefined : { width }}
      type="button"
    >
      <span className="truncate">{label}</span>
      {isActive ? (
        sort.direction === "asc" ? (
          <ArrowUp01Glyph className="size-3 shrink-0" />
        ) : (
          <ArrowDown01Glyph className="size-3 shrink-0" />
        )
      ) : null}
    </button>
  );
}
/**
 * The list's header: a label per column that sorts by it, and on a right
 * click the columns to show, the way the Finder's header offers them.
 */
export function FileSystemListHeader({
  columns,
  enabledColumns,
  nameLabel = "Name",
  onColumnsChange,
  onColumnWidthsChange,
  onSortColumnClick,
  sort,
}: {
  columns: typeof LIST_COLUMNS;
  enabledColumns: readonly FileSystemListColumn[];
  /** What the Name column's header says: the group scrolled to, as the Finder's does, where the rows are grouped. */
  nameLabel?: string;
  onColumnsChange: (columns: FileSystemListColumn[]) => void;
  onColumnWidthsChange: (
    widths: Partial<Record<FileSystemListColumn, number>>,
  ) => void;
  onSortColumnClick: (key: FileSystemSortKey) => void;
  sort: FileSystemSortState;
}) {
  const clampColumnWidth = (width: number) =>
    Math.round(
      Math.min(LIST_COLUMN_WIDTH_MAX, Math.max(LIST_COLUMN_WIDTH_MIN, width)),
    );
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className="flex h-7 shrink-0 items-stretch border-b px-3 text-xs font-medium text-muted-foreground select-none">
          <FileSystemListColumnHeader
            className="flex-1 pl-4"
            label={nameLabel}
            onClick={onSortColumnClick}
            sort={sort}
            sortKey="name"
          />
          {columns.map((column, columnIndex) => {
            const previous = columns[columnIndex - 1];
            return (
              <div
                className="relative shrink-0 border-l border-border/60"
                key={column.key}
                style={{ width: column.width }}
              >
                {column.key === "folder" ? (
                  <span className="flex h-full w-full items-center px-2">
                    <span className="truncate">{column.label}</span>
                  </span>
                ) : (
                  <FileSystemListColumnHeader
                    align={column.align}
                    className="w-full px-2"
                    label={column.label}
                    onClick={onSortColumnClick}
                    sort={sort}
                    sortKey={column.key}
                  />
                )}
                {/* The divider at the column's left edge. The columns are
                    laid out from the right, Name taking what is left, so
                    the divider trades width between the two columns it
                    separates and the rest stay put: dragged left, the
                    column before it narrows and truncates, the way the
                    Finder's does. Next to Name, only this column moves. */}
                <ResizeHandle
                  className="left-0 -translate-x-1/2"
                  getWidth={() => column.width}
                  grows="left"
                  // Back to their defaults, which an unset width reads as.
                  onReset={() => {
                    onColumnWidthsChange({
                      [column.key]: undefined,
                      ...(previous && { [previous.key]: undefined }),
                    });
                  }}
                  onResize={(width) => {
                    if (!previous) {
                      onColumnWidthsChange({
                        [column.key]: clampColumnWidth(width),
                      });
                      return;
                    }
                    // Both held within the bounds, so the pair's total
                    // never changes and the divider stops where either
                    // one would.
                    const total = column.width + previous.width;
                    const own = Math.min(
                      total - LIST_COLUMN_WIDTH_MIN,
                      Math.max(
                        total - LIST_COLUMN_WIDTH_MAX,
                        clampColumnWidth(width),
                      ),
                    );
                    onColumnWidthsChange({
                      [column.key]: own,
                      [previous.key]: total - own,
                    });
                  }}
                />
              </div>
            );
          })}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-44">
        {LIST_COLUMNS.map((column) => (
          <ContextMenuCheckboxItem
            checked={enabledColumns.includes(column.key)}
            key={column.key}
            onCheckedChange={(checked) => {
              onColumnsChange(
                LIST_COLUMNS.map(({ key }) => key).filter((key) =>
                  key === column.key ? checked : enabledColumns.includes(key),
                ),
              );
            }}
          >
            {column.label}
          </ContextMenuCheckboxItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
}
