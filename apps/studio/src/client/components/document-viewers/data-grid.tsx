import { displayLocale } from "@/client/lib/display-locale";
import { TOOLBAR_ICON_BUTTON_CLASSNAME } from "@/client/components/toolbar-control";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { guestBottomCorners } from "@/client/lib/guest-bottom-radius";
import { logger } from "@/client/lib/logger";
import { cn, commandKeyHeld } from "@/client/lib/utils";
import { type ReferenceElement } from "@floating-ui/dom";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CaretUpIcon } from "@phosphor-icons/react/CaretUp";
import { ColumnsIcon } from "@phosphor-icons/react/Columns";
import {
  type Column,
  type ColumnDef,
  columnFilteringFeature,
  type ColumnSizingState,
  columnSizingFeature,
  columnVisibilityFeature,
  type ColumnVisibilityState,
  createFilteredRowModel,
  createSortedRowModel,
  globalFilteringFeature,
  type ReactTable,
  rowSortingFeature,
  type SortingState,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import { Button } from "../ui/button";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "../ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { MenuScrollArea } from "../ui/menu-scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { AskButton } from "./ask-selection";
import {
  cellsForBlock,
  pastedCells,
  tableClipboardItem,
  type TableCopyFormat,
  toTabSeparated,
} from "./table-clipboard";
import { TABLE_COPY_ALTERNATES } from "./table-copy-formats";
import { TableCopyMenu } from "./table-copy-menu";
import { useCopyShortcut } from "./use-copy-shortcut";
import {
  ViewerRowCount,
  ViewerSearchField,
  ViewerToolbar,
  ViewerToolbarSpacer,
} from "./viewer-toolbar";
import "./data-grid.css";

const ROW_HEIGHT = 28;
const HEADER_HEIGHT = 30;
const MIN_COLUMN_WIDTH = 80;
const MAX_COLUMN_WIDTH = 420;
// Columns are sized from a sample rather than every row so a million-row table
// does not pay a full scan before first paint.
const WIDTH_SAMPLE_ROWS = 200;
const CHARACTER_WIDTH = 7.2;
const CELL_PADDING = 24;

const features = tableFeatures({
  columnFilteringFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  filteredRowModel: createFilteredRowModel(),
  globalFilteringFeature,
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
});

/**
 * A cell's display text, or `null` for a value that is genuinely absent.
 *
 * The distinction is not decoration: in a database `NULL` and the empty string
 * are different answers, and a grid that renders both as blank silently loses
 * which one it was looking at.
 */
export type CellValue = null | string;

/** A block of cells, by index into the grid's `rows` and `columns`, in the order shown. */
export interface GridBlock {
  columns: number[];
  rows: number[];
}

export interface GridColumn {
  /** Right, for columns whose values are numbers, so the digits line up. */
  align?: "left" | "right";
  name: string;
  /** The source's own type name, where it has one, shown beside the header. */
  type?: string;
}

/**
 * What a grid whose file can be written lets the reader do to it. Rows and
 * columns are indexes into the grid's own `rows` and `columns`, whatever
 * sort or filter is on screen.
 */
export interface GridEditing {
  /** Cells someone else just changed, as `row:column`, or `h:column` for a header, to light up. */
  flashed: ReadonlySet<string>;
  /**
   * Where a block of an earlier table, by its `rows`, is in this one, null for
   * a row or column that is gone, and whether the person's own edits are all
   * that came between.
   */
  follow: (
    from: CellValue[][],
    block: GridBlock,
  ) => {
    columns: (null | number)[];
    isOwn: boolean;
    rows: (null | number)[];
  };
  onAddColumn: () => void;
  /** Cells changed from the grid: typed or cleared. */
  onChange: (changes: { column: number; row: number; value: string }[]) => void;
  onDeleteRows: (rows: number[]) => void;
  onInsertRow: (row: number, where: "above" | "below") => void;
  /** Pasted values by row, and the row and column each row and column of them goes in, null past the last one shown. */
  onPaste: (paste: {
    columns: (null | number)[];
    rows: (null | number)[];
    values: string[][];
  }) => void;
  onRedo: () => void;
  onRenameColumn: (column: number, name: string) => void;
  onUndo: () => void;
}

interface CellPosition {
  column: number;
  row: number;
}

/** What is on screen: the table, and which of its rows and columns show, in order. */
interface GridView extends GridBlock {
  table: CellValue[][];
}

/** Selected cells, by their places in the view they were selected in. */
interface GridSelection {
  anchor: CellPosition;
  focus: CellPosition;
  view: GridView;
}

/**
 * The cells last copied out of a selection in any grid of this window, and the
 * text they went out as, so a paste of that text takes the cells themselves:
 * without the column names copied with them, and with the tabs and line breaks
 * inside them.
 */
let lastCopied: null | { text: string; values: string[][] } = null;

/** A cell open for typing, by its place on screen; row -1 is the header. */
interface EditingCell extends CellPosition {
  draft: string;
  /** The table when the cell opened, which stays on screen until it closes. */
  table: { columns: GridColumn[]; edit: GridEditing; rows: CellValue[][] };
}

/**
 * The tabular body shared by every viewer whose content is rows and columns:
 * delimited text, database tables, Parquet and line-delimited JSON.
 *
 * This is a reader, not a data tool. It shows a table, lets someone find a row
 * and take the values away, and stops there. Sorting, filtering and the row
 * model come from `@tanstack/react-table`; what is written here is the part no
 * headless table can give you, which is how the cells are drawn and how a
 * selection is built across them.
 *
 * It takes the whole table rather than a windowing callback. Every caller
 * already holds its rows in memory, and sorting and filtering are answered
 * across the entire set rather than the visible slice, so a paging interface
 * here would relocate that work without shrinking it.
 *
 * Rows and columns are both windowed. Columns matter as much as rows here: a
 * `SELECT *` across a wide table renders every column of every visible row, so
 * without it a forty-column export costs more per frame than a long one does.
 */
export function DataGrid({
  columns: latestColumns,
  commitCellRef,
  editing: latestEdit,
  marks,
  note,
  onAsk,
  revealRef,
  rows: latestRows,
  title,
}: {
  columns: GridColumn[];
  /** Filled, once a cell is opened, with a way to close it and write what was typed. */
  commitCellRef?: RefObject<(() => void) | null>;
  /** Makes cells editable, for a file this surface can write. */
  editing?: GridEditing;
  /** Numbered markers on cells, by `row:column` index into `rows` and `columns`: where staged asks start. */
  marks?: ReadonlyMap<string, number>;
  note?: string;
  /** Offers the selected block to Instrument, with a button over it; told where the block stands on screen. */
  onAsk?: (block: GridBlock, reference: ReferenceElement) => void;
  /** Filled with a way to bring a cell into view and select it, by index into `rows` and `columns`. */
  revealRef?: RefObject<
    ((cell: { column: number; row: number }) => void) | null
  >;
  rows: CellValue[][];
  title?: string;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [globalFilter, setGlobalFilter] = useState("");
  // Whether a copy of part of the grid carries the column names. On for the
  // formats that are unreadable without them, and a setting rather than a
  // second row of menu items, which is what the pair of Copy entries this
  // replaced had become.
  const [copyHeaders, setCopyHeaders] = useState(true);
  const [columnVisibility, setColumnVisibility] =
    useState<ColumnVisibilityState>({});
  const [columnSizing, setColumnSizing] = useState<ColumnSizingState>({});
  const [selection, setSelection] = useState<GridSelection | null>(null);
  const [editing, setEditing] = useState<EditingCell | null>(null);
  // A file written from elsewhere while a cell is open can move its row, so
  // the table under an open cell waits, and what was typed goes to the row it
  // was typed in.
  const { columns, edit, rows } =
    editing && latestEdit
      ? editing.table
      : { columns: latestColumns, edit: latestEdit, rows: latestRows };
  // Whether a pointer is building a selection, so the Comment button waits for
  // the drag to finish rather than chasing it.
  const [dragging, setDragging] = useState(false);

  // Held as state rather than a ref because both virtualizers and the copy
  // shortcut need it, and they need it on a render rather than whenever the
  // ref happens to be filled. `setGrid` is a stable identity, which matters:
  // an inline callback ref is a new function every render, so React detaches
  // and reattaches it each time, and the virtualizers can read the null.
  const [grid, setGrid] = useState<HTMLDivElement | null>(null);
  // Whether the empty table had focus as it went, for the grid that takes its
  // place when an undo restores its rows, so the next undo reaches it too.
  const emptyHadFocus = useRef(false);
  useEffect(() => {
    if (grid && emptyHadFocus.current) {
      emptyHadFocus.current = false;
      grid.focus({ preventScroll: true });
    }
  }, [grid]);

  const measured = useMemo(
    () => measureColumns({ columns, rows }),
    [columns, rows],
  );

  const columnDefs = useMemo<ColumnDef<typeof features, CellValue[]>[]>(
    () =>
      columns.map((column, index) => ({
        // Blank and absent are the same thing to sort and filter, and both are
        // reported as undefined because that is the only value `sortUndefined`
        // recognizes. What a cell displays is read off the row itself, so the
        // difference between an empty string and NULL survives for the reader.
        accessorFn: (row) => {
          const value = row[index];
          return value === null || value === undefined || value === ""
            ? undefined
            : value;
        },
        header: column.name,
        id: String(index),
        size: measured[index] ?? MIN_COLUMN_WIDTH,
        sortFn: compareCells,
        // Pins blanks to the end whichever way the column is sorted. A
        // comparator cannot do this itself: a descending sort negates whatever
        // it returns, so deliberate blanks-last becomes blanks-first.
        sortUndefined: "last",
      })),
    [columns, measured],
  );

  const table = useTable({
    columns: columnDefs,
    data: rows,
    features,
    globalFilterFn: containsText,
    onColumnSizingChange: setColumnSizing,
    onColumnVisibilityChange: setColumnVisibility,
    onGlobalFilterChange: setGlobalFilter,
    onSortingChange: setSorting,
    state: {
      columnSizing,
      columnVisibility,
      globalFilter,
      sorting,
    },
  });

  const visibleRows = table.getRowModel().rows;
  const visibleColumns = table.getVisibleLeafColumns();
  const view = useMemo(
    (): GridView => ({
      columns: visibleColumns.map((column) => Number(column.id)),
      rows: visibleRows.map((record) => record.index),
      table: rows,
    }),
    [rows, visibleColumns, visibleRows],
  );
  // The selection stays on the cells it was made on as rows are added, sorted
  // or filtered around them, so the next key never changes another row.
  if (selection && selection.view !== view) {
    setSelection(followSelection(selection, view, edit?.follow));
  }

  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual's functions can't be memoized; the compiler skips this component
  const rowVirtualizer = useVirtualizer({
    count: visibleRows.length,
    estimateSize: () => ROW_HEIGHT,
    getScrollElement: () => grid,
    overscan: 12,
  });

  const columnVirtualizer = useVirtualizer({
    count: visibleColumns.length,
    estimateSize: (index) =>
      visibleColumns[index]?.getSize() ?? MIN_COLUMN_WIDTH,
    getScrollElement: () => grid,
    horizontal: true,
    overscan: 3,
  });

  // The virtualizer measures each column once and caches it, and a new
  // `estimateSize` closure is not what invalidates that cache. Without this, a
  // resize drag changes every cell's width while leaving the offsets they are
  // placed at describing the old ones, so the columns to the right overlap.
  useEffect(() => {
    columnVirtualizer.measure();
  }, [columnSizing, columnVirtualizer]);

  const totalWidth = columnVirtualizer.getTotalSize();

  // A cell by its place in the data, found where the sort and filter put it.
  useEffect(() => {
    if (!revealRef) {
      return;
    }
    revealRef.current = ({ column, row }) => {
      const at = visibleRows.findIndex((record) => record.index === row);
      const across = visibleColumns.findIndex(
        (entry) => Number(entry.id) === column,
      );
      if (at === -1 || across === -1) {
        return;
      }
      rowVirtualizer.scrollToIndex(at, { align: "center" });
      columnVirtualizer.scrollToIndex(across);
      setSelection({
        anchor: { column: across, row: at },
        focus: { column: across, row: at },
        view,
      });
    };
  });

  const selectedRange = resolveRange({
    columnCount: visibleColumns.length,
    rowCount: visibleRows.length,
    selection,
  });

  const readSelection = (withHeaders: boolean) => {
    if (!selectedRange) {
      return null;
    }
    const taken = visibleColumns.slice(
      selectedRange.firstColumn,
      selectedRange.lastColumn + 1,
    );
    const block: string[][] = [];
    if (withHeaders) {
      block.push(taken.map((column) => columns[Number(column.id)]?.name ?? ""));
    }
    for (
      let row = selectedRange.firstRow;
      row <= selectedRange.lastRow;
      row += 1
    ) {
      const record = visibleRows[row];
      if (!record) {
        continue;
      }
      block.push(
        // A copied `NULL` goes out as nothing rather than the four letters,
        // which would paste as a string that happens to spell it.
        taken.map((column) => String(record.getValue(column.id) ?? "")),
      );
    }
    return block;
  };

  const copySelection = (format?: TableCopyFormat) => {
    const values = readSelection(false);
    const copied = readSelection(copyHeaders);
    if (values && copied) {
      lastCopied = { text: toTabSeparated(copied), values };
    }
    return copyBlock(copied, format);
  };

  // Everything the reader can currently see, headers first: the sort and the
  // filter they set up are part of what they are copying, and a hidden column
  // is one they have said they do not want.
  const readTable = () => [
    visibleColumns.map((column) => columns[Number(column.id)]?.name ?? ""),
    ...visibleRows.map((record) =>
      visibleColumns.map((column) => String(record.getValue(column.id) ?? "")),
    ),
  ];

  // The grid is a stack of divs rather than a real table, and text selection is
  // off across it, so the browser has no selection of its own to copy and its
  // menu would offer nothing. Both the shortcut and the menu below are what
  // make a selection reachable at all.
  useCopyShortcut({
    container: grid,
    // A cell open for typing copies its own text, as any text field does.
    onCopy: () => !editing && copySelection(),
  });

  const extendTo = (position: CellPosition, extend: boolean) => {
    setSelection((current) =>
      extend && current?.view === view
        ? { anchor: current.anchor, focus: position, view }
        : { anchor: position, focus: position, view },
    );
  };

  /** The selected block, by index into `rows` and `columns`. */
  const selectedBlock = (): GridBlock | null => {
    if (!selectedRange) {
      return null;
    }
    const taken = visibleColumns.slice(
      selectedRange.firstColumn,
      selectedRange.lastColumn + 1,
    );
    const block: GridBlock = {
      columns: taken.map((column) => Number(column.id)),
      rows: [],
    };
    for (
      let row = selectedRange.firstRow;
      row <= selectedRange.lastRow;
      row += 1
    ) {
      const record = visibleRows[row];
      if (record) {
        block.rows.push(record.index);
      }
    }
    return block;
  };

  /** What a cell on screen holds, by its place on screen; row -1 is the header. */
  const valueAt = ({ column, row }: CellPosition) => {
    const id = visibleColumns[column]?.id;
    if (id === undefined) {
      return "";
    }
    return row === -1
      ? (columns[Number(id)]?.name ?? "")
      : (visibleRows[row]?.original[Number(id)] ?? "");
  };

  const scrollToCell = ({ column, row }: CellPosition) => {
    if (row >= 0) {
      rowVirtualizer.scrollToIndex(row);
    }
    columnVirtualizer.scrollToIndex(column);
  };

  const startEdit = (position: CellPosition, typed?: string) => {
    if (!edit || !visibleColumns[position.column]) {
      return;
    }
    if (position.row !== -1 && !visibleRows[position.row]) {
      return;
    }
    scrollToCell(position);
    setEditing({
      ...position,
      draft: typed ?? valueAt(position),
      table: { columns, edit, rows },
    });
  };

  /** The cell `step` along from one, reading each row on into the next. */
  const cellAcross = (from: CellPosition, step: number): CellPosition => {
    const width = visibleColumns.length;
    const last = Math.max(width * visibleRows.length - 1, 0);
    const at = Math.min(
      Math.max(from.row * width + from.column + step, 0),
      last,
    );
    return { column: at % width, row: Math.floor(at / width) };
  };

  /**
   * Writes the open cell back if it changed, then steps the selection the way
   * the key that closed it asks: Enter down, Tab across, shifted the other way.
   * Tab goes on from a row's last cell to the next row's first.
   */
  const commitEdit = (move?: { column: number; row: number }) => {
    if (!editing || !edit) {
      return;
    }
    const { column, draft, row } = editing;
    setEditing(null);
    const id = visibleColumns[column]?.id;
    if (id !== undefined && draft !== valueAt(editing)) {
      if (row === -1) {
        edit.onRenameColumn(Number(id), draft);
      } else {
        const record = visibleRows[row];
        if (record) {
          edit.onChange([
            { column: Number(id), row: record.index, value: draft },
          ]);
        }
      }
    }
    if (move) {
      const from = { column, row: Math.max(row, 0) };
      const target =
        move.column === 0
          ? {
              column,
              row: Math.min(
                Math.max(from.row + move.row, 0),
                visibleRows.length - 1,
              ),
            }
          : cellAcross(from, move.column);
      extendTo(target, false);
      scrollToCell(target);
    }
    grid?.focus({ preventScroll: true });
  };

  /** Empties every selected cell, as Delete does in a spreadsheet. */
  const clearSelection = () => {
    const block = selectedBlock();
    if (!block || !edit) {
      return;
    }
    const changes = block.rows.flatMap((row) =>
      block.columns.flatMap((column) =>
        (rows[row]?.[column] ?? "") === "" ? [] : [{ column, row, value: "" }],
      ),
    );
    if (changes.length > 0) {
      edit.onChange(changes);
    }
  };

  /**
   * Pastes tab-separated text (what a spreadsheet or this grid copies) from
   * the top left of the selected block rightwards and down, over the rows as
   * they are sorted and filtered on screen. A single value fills the block.
   */
  const pasteText = (text: string) => {
    if (!edit || !selectedRange || text === "") {
      return;
    }
    const { firstColumn, firstRow, lastColumn, lastRow } = selectedRange;
    const values = cellsForBlock(
      text.replaceAll("\r\n", "\n") === lastCopied?.text
        ? lastCopied.values
        : pastedCells(text),
      {
        columns: lastColumn - firstColumn + 1,
        rows: lastRow - firstRow + 1,
      },
    );
    const width = values.reduce(
      (widest, row) => Math.max(widest, row.length),
      0,
    );
    edit.onPaste({
      columns: Array.from({ length: width }, (_, offset) => {
        const id = visibleColumns[firstColumn + offset]?.id;
        return id === undefined ? null : Number(id);
      }),
      rows: values.map(
        (_, offset) => visibleRows[firstRow + offset]?.index ?? null,
      ),
      values,
    });
  };

  /** The platform's undo and redo. Reports whether it acted. */
  const undoKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!edit || !commandKeyHeld(event) || event.key.toLowerCase() !== "z") {
      return false;
    }
    event.preventDefault();
    if (event.shiftKey) {
      edit.onRedo();
    } else {
      edit.onUndo();
    }
    return true;
  };

  /**
   * The keys that edit rather than move: Enter or F2 opens the focused cell,
   * typing opens it on what was typed, Delete empties the selection, and the
   * platform's undo and redo step through the edits. Reports whether it acted.
   */
  const editKey = (event: KeyboardEvent<HTMLDivElement>, at: CellPosition) => {
    if (!edit) {
      return false;
    }
    if (undoKey(event)) {
      return true;
    }
    if (!selection) {
      return false;
    }
    if (event.key === "Enter" || event.key === "F2") {
      event.preventDefault();
      startEdit(at);
      return true;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      const target = cellAcross(at, event.shiftKey ? -1 : 1);
      extendTo(target, false);
      scrollToCell(target);
      return true;
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      clearSelection();
      return true;
    }
    if (event.key.length === 1 && !commandKeyHeld(event) && !event.altKey) {
      event.preventDefault();
      startEdit(at, event.key);
      return true;
    }
    return false;
  };

  /**
   * Moves the focused cell, extending the block from its anchor when shift is
   * held. `role="grid"` promises this, and without it there is no way to build
   * a selection, and so no way to reach the copy shortcut, without a pointer.
   */
  const moveSelection = (event: KeyboardEvent<HTMLDivElement>) => {
    if (visibleRows.length === 0 || visibleColumns.length === 0) {
      return;
    }
    const from = selection?.focus ?? { column: 0, row: 0 };
    let to: CellPosition;

    if (edit && editKey(event, from)) {
      return;
    }

    switch (event.key) {
      case "ArrowDown": {
        to = { column: from.column, row: from.row + 1 };
        break;
      }
      case "ArrowLeft": {
        to = { column: from.column - 1, row: from.row };
        break;
      }
      case "ArrowRight": {
        to = { column: from.column + 1, row: from.row };
        break;
      }
      case "ArrowUp": {
        to = { column: from.column, row: from.row - 1 };
        break;
      }
      // Home and End run along the row on their own, and to the corners of the
      // whole table with the platform modifier, as a spreadsheet does.
      case "End": {
        to = {
          column: visibleColumns.length - 1,
          row: commandKeyHeld(event) ? visibleRows.length - 1 : from.row,
        };
        break;
      }
      case "Home": {
        to = { column: 0, row: commandKeyHeld(event) ? 0 : from.row };
        break;
      }
      default: {
        return;
      }
    }
    event.preventDefault();

    // With nothing selected yet the first press lands on the first cell rather
    // than stepping off it, since there is nothing to step from.
    const target = selection
      ? {
          column: Math.min(Math.max(to.column, 0), visibleColumns.length - 1),
          row: Math.min(Math.max(to.row, 0), visibleRows.length - 1),
        }
      : { column: 0, row: 0 };

    extendTo(target, event.shiftKey);
    rowVirtualizer.scrollToIndex(target.row);
    columnVirtualizer.scrollToIndex(target.column);
  };

  const filtered = visibleRows.length !== rows.length;

  const block = selectedBlock();
  const isReshaped = sorting.length > 0 || globalFilter !== "";
  const askable =
    onAsk !== undefined &&
    !editing &&
    !dragging &&
    block !== null &&
    block.rows.length * block.columns.length > 1;
  // The button stands over the selected cells that are drawn, and follows
  // them as the grid scrolls.
  const askReference = useMemo(
    () => ({
      contextElement: grid ?? undefined,
      getBoundingClientRect: () => {
        const cells = grid?.querySelectorAll(
          '[role="gridcell"][aria-selected="true"]',
        );
        const bounds = grid?.getBoundingClientRect() ?? new DOMRect();
        if (!cells || cells.length === 0) {
          return new DOMRect(bounds.left, bounds.top, 0, 0);
        }
        let top = Infinity;
        let left = Infinity;
        let right = -Infinity;
        let bottom = -Infinity;
        for (const cell of cells) {
          const box = cell.getBoundingClientRect();
          top = Math.min(top, box.top);
          left = Math.min(left, box.left);
          right = Math.max(right, box.right);
          bottom = Math.max(bottom, box.bottom);
        }
        // Clamped to the grid, so a block scrolled partly out of view keeps
        // its button inside the panel.
        top = Math.max(top, bounds.top + HEADER_HEIGHT);
        return new DOMRect(left, top, right - left, Math.max(bottom - top, 0));
      },
    }),
    [grid],
  );

  // A pointer held over the grid is a selection being built; it ends
  // wherever the button is let go.
  useEffect(() => {
    if (!dragging) {
      return;
    }
    const onUp = () => {
      setDragging(false);
    };
    document.addEventListener("pointerup", onUp);
    return () => {
      document.removeEventListener("pointerup", onUp);
    };
  }, [dragging]);

  const editingLeft = editing
    ? (columnVirtualizer.measurementsCache[editing.column]?.start ?? 0)
    : 0;
  const editingWidth = editing
    ? (visibleColumns[editing.column]?.getSize() ?? MIN_COLUMN_WIDTH)
    : 0;

  const emptyState = describeEmptyGrid({
    clearFilter: () => {
      setGlobalFilter("");
    },
    rowCount: rows.length,
    showAllColumns: () => {
      table.resetColumnVisibility();
    },
    visibleColumnCount: visibleColumns.length,
    visibleRowCount: visibleRows.length,
  });

  return (
    <>
      <ViewerToolbar>
        <ViewerRowCount
          note={note}
          shown={filtered ? visibleRows.length : undefined}
          title={title}
          total={rows.length}
        />
        <ViewerToolbarSpacer />
        <div className="flex shrink-0 items-center gap-0.5">
          <TableCopyMenu
            onCopy={(format) => {
              copyBlock(readTable(), format);
            }}
          />
          <ColumnMenu columns={columns} table={table} />
        </div>
        <ViewerSearchField
          label="Filter rows"
          onQueryChange={setGlobalFilter}
          query={globalFilter}
        />
      </ViewerToolbar>

      {emptyState ? (
        <div
          className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-8 text-center outline-none"
          onKeyDown={undoKey}
          ref={
            edit
              ? (element) => {
                  focusIfUnfocused(element);
                  return () => {
                    emptyHadFocus.current = document.activeElement === element;
                  };
                }
              : undefined
          }
          tabIndex={edit ? -1 : undefined}
        >
          <p className="text-sm text-muted-foreground">{emptyState.text}</p>
          {emptyState.label && (
            <Button onClick={emptyState.onAct} size="sm" variant="outline">
              {emptyState.label}
            </Button>
          )}
        </div>
      ) : (
        <ContextMenu>
          {/* Nothing selected, read only and in its own order: no menu. */}
          <ContextMenuTrigger asChild disabled={!block && !edit && !isReshaped}>
            <div
              // `select-none` because a drag has to mean one thing. Without it a
              // drag across cells builds the grid's range and the browser's own
              // text selection at the same time, and since the copy shortcut
              // answers with the range, what the reader can see highlighted is
              // not what lands on their clipboard.
              className="min-h-0 flex-1 overflow-auto outline-none select-none scroll-fade-none focus-visible:outline-[2px] focus-visible:-outline-offset-2 focus-visible:outline-ring/50 focus-visible:[outline-style:solid]"
              // Its ring is drawn inside its edges, so it takes the bottom
              // corners of the pane it fills, which would otherwise clip it.
              onFocus={(event) => {
                if (event.target !== event.currentTarget) {
                  return;
                }
                const { bottomLeft, bottomRight } = guestBottomCorners(
                  event.currentTarget,
                );
                event.currentTarget.style.borderBottomLeftRadius = bottomLeft;
                event.currentTarget.style.borderBottomRightRadius = bottomRight;
              }}
              onKeyDown={moveSelection}
              onPaste={(event) => {
                if (edit && !editing) {
                  event.preventDefault();
                  pasteText(event.clipboardData.getData("text/plain"));
                }
              }}
              onPointerDown={(event) => {
                if (event.button === 0) {
                  setDragging(true);
                }
                // A click elsewhere in the grid closes the open cell, which
                // blurring it writes back.
                if (
                  !(
                    event.target instanceof HTMLElement &&
                    event.target.closest("[data-grid-editor]")
                  )
                ) {
                  grid?.focus({ preventScroll: true });
                }
              }}
              ref={setGrid}
              role="grid"
              tabIndex={0}
            >
              <div
                className="relative text-[0.8125rem]"
                style={{
                  height: rowVirtualizer.getTotalSize() + HEADER_HEIGHT,
                  width: totalWidth,
                }}
              >
                <div
                  className="sticky top-0 z-20 bg-card"
                  role="row"
                  style={{ height: HEADER_HEIGHT }}
                >
                  {columnVirtualizer.getVirtualItems().map((virtualColumn) => {
                    const column = visibleColumns[virtualColumn.index];
                    return column ? (
                      <HeaderCell
                        column={column}
                        flash={edit?.flashed.has(`h:${column.id}`) ?? false}
                        key={column.id}
                        left={virtualColumn.start}
                        onResize={(size) => {
                          setColumnSizing((sizing) => ({
                            ...sizing,
                            [column.id]: size,
                          }));
                        }}
                        spec={columns[Number(column.id)]}
                      />
                    ) : null;
                  })}
                </div>

                {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                  const record = visibleRows[virtualRow.index];
                  if (!record) {
                    return null;
                  }
                  return (
                    <div
                      className={cn(
                        // `top-0` matters: without it an absolutely positioned
                        // row falls back to its static position, which is below
                        // the header already in flow, and the header offset in
                        // the transform below is then counted a second time.
                        "absolute inset-x-0 top-0",
                        virtualRow.index % 2 === 1 && "bg-muted/30",
                      )}
                      key={record.id}
                      role="row"
                      style={{
                        height: virtualRow.size,
                        transform: `translateY(${virtualRow.start + HEADER_HEIGHT}px)`,
                      }}
                    >
                      {columnVirtualizer
                        .getVirtualItems()
                        .map((virtualColumn) => {
                          const column = visibleColumns[virtualColumn.index];
                          if (!column) {
                            return null;
                          }
                          const position = {
                            column: virtualColumn.index,
                            row: virtualRow.index,
                          };
                          return (
                            <BodyCell
                              align={columns[Number(column.id)]?.align}
                              flash={
                                edit?.flashed.has(
                                  `${record.index}:${column.id}`,
                                ) ?? false
                              }
                              key={column.id}
                              left={virtualColumn.start}
                              mark={marks?.get(`${record.index}:${column.id}`)}
                              onEdit={edit ? startEdit : undefined}
                              onSelect={extendTo}
                              position={position}
                              selected={inRange(selectedRange, position)}
                              value={record.original[Number(column.id)] ?? null}
                              width={column.getSize()}
                            />
                          );
                        })}
                    </div>
                  );
                })}

                {editing && (
                  <CellEditor
                    commitRef={commitCellRef}
                    draft={editing.draft}
                    height={ROW_HEIGHT}
                    left={editingLeft}
                    onCancel={() => {
                      setEditing(null);
                      grid?.focus({ preventScroll: true });
                    }}
                    onChange={(draft) => {
                      setEditing({ ...editing, draft });
                    }}
                    onCommit={commitEdit}
                    top={
                      editing.row === -1
                        ? (grid?.scrollTop ?? 0)
                        : editing.row * ROW_HEIGHT + HEADER_HEIGHT
                    }
                    width={editingWidth}
                  />
                )}
              </div>
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent
            onCloseAutoFocus={(event) => {
              // The menu had the keyboard as the cell opened.
              const cell = grid?.querySelector("[data-grid-editor]");
              if (cell instanceof HTMLElement) {
                event.preventDefault();
                cell.focus({ preventScroll: true });
              }
            }}
          >
            {block && onAsk && (
              <>
                <ContextMenuItem
                  onSelect={() => {
                    // The block's box as the menu closes, since the
                    // selection it came from goes with the menu.
                    const box = askReference.getBoundingClientRect();
                    onAsk(block, { getBoundingClientRect: () => box });
                  }}
                >
                  Comment
                </ContextMenuItem>
                <ContextMenuSeparator />
              </>
            )}
            {block && (
              <>
                <ContextMenuItem
                  onSelect={() => {
                    copySelection();
                  }}
                >
                  Copy Selection
                  <ContextMenuShortcut>
                    {formatAcceleratorText("CmdOrCtrl+C")}
                  </ContextMenuShortcut>
                </ContextMenuItem>
                {TABLE_COPY_ALTERNATES.map(({ format, label }) => (
                  <ContextMenuItem
                    key={format}
                    onSelect={() => {
                      copySelection(format);
                    }}
                  >
                    {label}
                  </ContextMenuItem>
                ))}
                <ContextMenuCheckboxItem
                  checked={copyHeaders}
                  onSelect={(event) => {
                    // Kept open: this is a setting for the item the reader is
                    // about to pick, not an action of its own.
                    event.preventDefault();
                    setCopyHeaders(!copyHeaders);
                  }}
                >
                  Include Headers
                </ContextMenuCheckboxItem>
              </>
            )}
            {edit && (
              <GridEditMenuItems
                block={block}
                columnName={(column) => columns[column]?.name ?? ""}
                edit={edit}
                onEdit={() => {
                  if (selection) {
                    startEdit(selection.focus);
                  }
                }}
                onRename={() => {
                  if (selection) {
                    startEdit({ column: selection.focus.column, row: -1 });
                  }
                }}
              />
            )}
            {isReshaped && (
              <>
                {block || edit ? <ContextMenuSeparator /> : null}
                <ContextMenuItem
                  onSelect={() => {
                    setSelection(null);
                    setGlobalFilter("");
                    setSorting([]);
                  }}
                >
                  Reset Sort and Filter
                </ContextMenuItem>
              </>
            )}
          </ContextMenuContent>
        </ContextMenu>
      )}
      {askable && (
        <AskButton
          onAsk={() => {
            const box = askReference.getBoundingClientRect();
            onAsk(block, { getBoundingClientRect: () => box });
            // Asked, so the button goes; the cell the selection ended on stays.
            setSelection((current) =>
              current ? { ...current, anchor: current.focus } : null,
            );
          }}
          onDismiss={() => {
            setSelection(null);
          }}
          reference={askReference}
        />
      )}
    </>
  );
}

function BodyCell({
  align,
  flash,
  left,
  mark,
  onEdit,
  onSelect,
  position,
  selected,
  value,
  width,
}: {
  align?: "left" | "right";
  flash: boolean;
  left: number;
  /** The number of a staged ask that starts at this cell, worn in its corner. */
  mark?: number;
  onEdit?: (position: CellPosition) => void;
  onSelect: (position: CellPosition, extend: boolean) => void;
  position: CellPosition;
  selected: boolean;
  value: CellValue;
  width: number;
}) {
  return (
    <div
      aria-selected={selected}
      className={cn(
        "absolute top-0 h-full truncate border-r border-b border-border/40 px-2 py-1",
        align === "right" && "text-right tabular-nums",
        selected && "bg-brand-500/25",
        flash && "animate-[grid-flash_1.6s_ease-out]",
      )}
      onDoubleClick={
        onEdit
          ? () => {
              onEdit(position);
            }
          : undefined
      }
      onPointerDown={(event) => {
        // Right-click keeps whatever is already selected when it lands inside
        // it, so "Copy" in the menu copies the block the user built rather
        // than collapsing it to the one cell they happened to aim at.
        if (event.button === 2 && selected) {
          return;
        }
        onSelect(position, event.shiftKey);
      }}
      onPointerEnter={(event) => {
        // Buttons is a bitmask of what is currently held, so this extends only
        // during a drag rather than on any pointer that crosses the cell.
        if (event.buttons === 1) {
          onSelect(position, true);
        }
      }}
      role="gridcell"
      style={{ left, width }}
      title={value ?? undefined}
    >
      {value ?? <span className="text-muted-foreground/60 italic">NULL</span>}
      {mark !== undefined && (
        <span className="pointer-events-none absolute top-0.5 right-0.5 grid size-3.5 place-items-center rounded-full bg-brand-600 text-[9px] leading-none font-semibold text-white not-italic tabular-nums dark:bg-brand-500">
          {mark}
        </span>
      )}
    </div>
  );
}

/**
 * The open cell: a text box laid over it, as wide as its column and growing
 * with its lines. Enter and Tab write it back and move on (shifted, the other
 * way), Option+Enter starts a new line in it, Escape leaves it as it was, and
 * leaving it any other way writes it back where it stands.
 */
function CellEditor({
  commitRef,
  draft,
  height,
  left,
  onCancel,
  onChange,
  onCommit,
  top,
  width,
}: {
  commitRef?: RefObject<(() => void) | null>;
  draft: string;
  height: number;
  left: number;
  onCancel: () => void;
  onChange: (draft: string) => void;
  onCommit: (move?: { column: number; row: number }) => void;
  top: number;
  width: number;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // Set when a key has already closed the cell, so the blur that follows
  // does not write it a second time.
  const closed = useRef(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    element.focus({ preventScroll: true });
    element.setSelectionRange(element.value.length, element.value.length);
  }, []);

  useEffect(() => {
    if (commitRef) {
      commitRef.current = () => {
        if (!closed.current) {
          closed.current = true;
          onCommit();
        }
      };
    }
  });

  const lines = Math.min(draft.split("\n").length, 8);

  return (
    <textarea
      aria-label="Cell"
      className="absolute z-30 resize-none rounded-xs bg-background px-2 py-1 leading-5 shadow-md outline-2 -outline-offset-1 outline-ring"
      data-grid-editor
      onBlur={() => {
        if (!closed.current) {
          closed.current = true;
          onCommit();
        }
      }}
      onChange={(event) => {
        onChange(event.target.value);
      }}
      onKeyDown={(event) => {
        // Kept from the grid, whose keys move the selection.
        event.stopPropagation();
        if (event.nativeEvent.isComposing) {
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          closed.current = true;
          onCancel();
          return;
        }
        if (event.key === "Enter" && event.altKey) {
          event.preventDefault();
          const element = event.currentTarget;
          const { selectionEnd, selectionStart, value } = element;
          // Written before the caret moves, so a key right after lands at it.
          flushSync(() => {
            onChange(
              `${value.slice(0, selectionStart)}\n${value.slice(selectionEnd)}`,
            );
          });
          element.setSelectionRange(selectionStart + 1, selectionStart + 1);
          return;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          event.preventDefault();
          closed.current = true;
          const step = event.shiftKey ? -1 : 1;
          onCommit(
            event.key === "Enter"
              ? { column: 0, row: step }
              : { column: step, row: 0 },
          );
        }
      }}
      ref={ref}
      spellCheck={false}
      style={{
        height: Math.max(height, lines * 20 + 8),
        left,
        minWidth: Math.max(width, 160),
        top,
      }}
      value={draft}
    />
  );
}

function ColumnMenu({
  columns,
  table,
}: {
  columns: GridColumn[];
  table: ReactTable<typeof features, CellValue[]>;
}) {
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              aria-label="Columns"
              disabled={columns.length === 0}
              className={TOOLBAR_ICON_BUTTON_CLASSNAME}
              size="icon-sm"
              variant="ghost"
            >
              <ColumnsIcon className="size-4" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Columns</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="flex flex-col p-0">
        <MenuScrollArea className="max-h-80">
          {table.getAllLeafColumns().map((column) => (
            <DropdownMenuCheckboxItem
              checked={column.getIsVisible()}
              key={column.id}
              onSelect={(event) => {
                // Kept open so several columns can be turned off in one visit.
                event.preventDefault();
                column.toggleVisibility();
              }}
            >
              <span className="truncate">
                {columns[Number(column.id)]?.name ?? column.id}
              </span>
            </DropdownMenuCheckboxItem>
          ))}
        </MenuScrollArea>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Compares two cells as numbers when both read as numbers and as text
 * otherwise, so a column of counts does not sort 10 before 9.
 *
 * Blanks never reach here. The accessor reports them as undefined and
 * `sortUndefined` keeps them at the end whichever way the column is sorted,
 * which is not something a comparator can arrange for itself.
 */
function compareCells(
  first: { getValue: (id: string) => unknown },
  second: { getValue: (id: string) => unknown },
  columnId: string,
) {
  const left = first.getValue(columnId);
  const right = second.getValue(columnId);
  const leftText = typeof left === "string" ? left : "";
  const rightText = typeof right === "string" ? right : "";

  if (leftText === rightText) {
    return 0;
  }
  const leftNumber = Number(leftText);
  const rightNumber = Number(rightText);
  if (!Number.isNaN(leftNumber) && !Number.isNaN(rightNumber)) {
    return leftNumber - rightNumber;
  }
  return leftText.localeCompare(rightText);
}

function containsText(
  row: { getValue: (id: string) => unknown },
  columnId: string,
  query: string,
) {
  if (query === "") {
    return true;
  }
  const value = row.getValue(columnId);
  return (
    typeof value === "string" &&
    value.toLowerCase().includes(query.toLowerCase())
  );
}

/**
 * Puts a block of cells on the clipboard, reporting whether there was anything
 * to write. The caller uses that answer to decide whether it has handled the
 * keystroke or should let the browser have it.
 */
function copyBlock(block: null | string[][], format?: TableCopyFormat) {
  if (!block || block.length === 0) {
    return false;
  }
  navigator.clipboard
    .write([tableClipboardItem(block, format)])
    .catch((error: unknown) => {
      logger.error("Copying the selection failed", error);
    });
  return true;
}

/**
 * Takes the focus a grid had when its last row was deleted, so undo still
 * reaches it, and leaves focus that is somewhere else.
 */
function focusIfUnfocused(element: HTMLElement | null) {
  if (document.activeElement === document.body) {
    element?.focus({ preventScroll: true });
  }
}

/**
 * What to tell the reader when the grid has nothing to draw, or null when it
 * has something.
 *
 * Keeping the three apart matters more than it looks. An empty table is the
 * file, and nothing can be done about it. The other two are states the reader
 * put the grid into, and unless something names them a hidden last column or an
 * unmatched filter reads as a viewer that broke, with the way back out of it
 * invisible.
 */
function describeEmptyGrid({
  clearFilter,
  rowCount,
  showAllColumns,
  visibleColumnCount,
  visibleRowCount,
}: {
  clearFilter: () => void;
  rowCount: number;
  showAllColumns: () => void;
  visibleColumnCount: number;
  visibleRowCount: number;
}): null | { label?: string; onAct?: () => void; text: string } {
  // Emptiness is checked before hidden columns because a file with nothing in
  // it has no columns either, and reporting that as columns the reader hid
  // offers them a button that cannot put back what was never there.
  if (rowCount === 0) {
    return { text: "This table has no rows." };
  }
  if (visibleColumnCount === 0) {
    return {
      label: "Show all columns",
      onAct: showAllColumns,
      text: "Every column is hidden.",
    };
  }
  if (visibleRowCount === 0) {
    return {
      label: "Clear filter",
      onAct: clearFilter,
      text: "No rows match the filter.",
    };
  }
  return null;
}

/**
 * A selection in the view that took its own's place. A block whose rows or
 * columns no longer stand together, in order, leaves the cell it ended on.
 * Rows the person took out leave the one below them, or above at the end; any
 * other cell that is gone or hidden leaves nothing.
 */
function followSelection(
  { anchor, focus, view: from }: GridSelection,
  view: GridView,
  follow: GridEditing["follow"] | undefined,
): GridSelection | null {
  const firstRow = Math.min(anchor.row, focus.row);
  const lastRow = Math.max(anchor.row, focus.row);
  const firstColumn = Math.min(anchor.column, focus.column);
  const followed = (block: GridBlock) =>
    from.table === view.table || !follow
      ? { ...block, isOwn: true }
      : follow(from.table, block);
  const now = followed({
    columns: from.columns.slice(
      firstColumn,
      Math.max(anchor.column, focus.column) + 1,
    ),
    rows: from.rows.slice(firstRow, lastRow + 1),
  });
  const rows = placesOf(now.rows, view.rows);
  const columns = placesOf(now.columns, view.columns);
  const focused = {
    column: columns[focus.column - firstColumn] ?? -1,
    row: rows[focus.row - firstRow] ?? -1,
  };
  if (now.isOwn && now.rows[focus.row - firstRow] === null) {
    const beside = followed({
      columns: [],
      rows: [lastRow + 1, firstRow - 1].flatMap((row) => from.rows[row] ?? []),
    });
    const row = placesOf(beside.rows, view.rows).find((place) => place !== -1);
    const cell = { column: focused.column, row: row ?? -1 };
    return cell.row === -1 || cell.column === -1
      ? null
      : { anchor: cell, focus: cell, view };
  }
  if (focused.row === -1 || focused.column === -1) {
    return null;
  }
  const isWhole = [rows, columns].every((places) =>
    places.every((place, index) => place === (places[0] ?? 0) + index),
  );
  return {
    anchor: isWhole
      ? {
          column: columns[anchor.column - firstColumn] ?? focused.column,
          row: rows[anchor.row - firstRow] ?? focused.row,
        }
      : focused,
    focus: focused,
    view,
  };
}

/** Where each of `wanted` is in `shown`, or -1. */
function placesOf(wanted: (null | number)[], shown: number[]) {
  const places = new Map(shown.map((index, place) => [index, place]));
  return wanted.map((index) =>
    index === null ? -1 : (places.get(index) ?? -1),
  );
}

/** What a writable grid's menu adds: editing the cell, and rows and columns. */
function GridEditMenuItems({
  block,
  columnName,
  edit,
  onEdit,
  onRename,
}: {
  block: GridBlock | null;
  columnName: (column: number) => string;
  edit: GridEditing;
  onEdit: () => void;
  onRename: () => void;
}) {
  const firstRow = block?.rows[0];
  const lastRow = block?.rows.at(-1);
  const firstColumn = block?.columns[0];
  const rowCount = block?.rows.length ?? 0;
  return (
    <>
      {block && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={onEdit}>
            Edit Cell
            <ContextMenuShortcut>
              {formatAcceleratorText("Enter")}
            </ContextMenuShortcut>
          </ContextMenuItem>
        </>
      )}
      {firstRow !== undefined && lastRow !== undefined && (
        <>
          <ContextMenuItem
            onSelect={() => {
              edit.onInsertRow(firstRow, "above");
            }}
          >
            Insert Row Above
          </ContextMenuItem>
          <ContextMenuItem
            onSelect={() => {
              edit.onInsertRow(lastRow, "below");
            }}
          >
            Insert Row Below
          </ContextMenuItem>
          <ContextMenuItem
            onSelect={() => {
              edit.onDeleteRows(block?.rows ?? []);
            }}
            variant="destructive"
          >
            {rowCount > 1
              ? `Delete ${rowCount.toLocaleString(displayLocale)} Rows`
              : "Delete Row"}
          </ContextMenuItem>
        </>
      )}
      {block && <ContextMenuSeparator />}
      {firstColumn !== undefined && (
        <ContextMenuItem onSelect={onRename}>
          {`Rename “${columnName(firstColumn) || "column"}”`}
        </ContextMenuItem>
      )}
      <ContextMenuItem onSelect={edit.onAddColumn}>Add Column</ContextMenuItem>
    </>
  );
}

function HeaderCell({
  column,
  flash,
  left,
  onResize,
  spec,
}: {
  column: Column<typeof features, CellValue[]>;
  flash: boolean;
  left: number;
  onResize: (size: number) => void;
  spec?: GridColumn;
}) {
  // The column is the same object from one render to the next while its sort
  // and size change, so memoizing on it would draw them stale.
  "use no memo";

  const sorted = column.getIsSorted();

  return (
    <div
      className={cn(
        "absolute top-0 flex h-full items-center border-r border-b border-border/60 bg-card",
        flash && "animate-[grid-flash_1.6s_ease-out]",
      )}
      role="columnheader"
      style={{ left, width: column.getSize() }}
    >
      <button
        className="flex min-w-0 flex-1 items-center gap-1 px-2 text-left font-medium hover:text-foreground"
        onClick={() => {
          column.toggleSorting();
        }}
        title={spec?.type ? `${spec.name} (${spec.type})` : spec?.name}
        type="button"
      >
        <span className="min-w-0 flex-1 truncate">{spec?.name}</span>
        {sorted === "asc" && <CaretUpIcon className="size-3 shrink-0" />}
        {sorted === "desc" && <CaretDownIcon className="size-3 shrink-0" />}
      </button>
      {/* Dragging the edge resizes; the handle is the full height of the
          header so it can be grabbed without aiming. */}
      <div
        className="absolute inset-y-0 right-0 w-1 cursor-col-resize touch-none hover:bg-brand-500/60"
        onDoubleClick={() => {
          column.resetSize();
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          const handle = event.currentTarget;
          handle.setPointerCapture(event.pointerId);
          const startX = event.clientX;
          const startSize = column.getSize();
          const move = (moved: PointerEvent) => {
            onResize(startSize + moved.clientX - startX);
          };
          const end = () => {
            handle.removeEventListener("pointermove", move);
            handle.removeEventListener("pointerup", end);
            handle.removeEventListener("pointercancel", end);
          };
          handle.addEventListener("pointermove", move);
          handle.addEventListener("pointerup", end);
          handle.addEventListener("pointercancel", end);
        }}
      />
    </div>
  );
}

function inRange(
  range: null | ReturnType<typeof resolveRange>,
  position: CellPosition,
) {
  if (!range) {
    return false;
  }
  return (
    position.row >= range.firstRow &&
    position.row <= range.lastRow &&
    position.column >= range.firstColumn &&
    position.column <= range.lastColumn
  );
}

function measureColumns({
  columns,
  rows,
}: {
  columns: GridColumn[];
  rows: CellValue[][];
}) {
  const sample = rows.slice(0, WIDTH_SAMPLE_ROWS);
  return columns.map((column, index) => {
    let widest = column.name.length;
    for (const row of sample) {
      widest = Math.max(widest, row[index]?.length ?? 0);
    }
    return Math.min(
      Math.max(widest * CHARACTER_WIDTH + CELL_PADDING, MIN_COLUMN_WIDTH),
      MAX_COLUMN_WIDTH,
    );
  });
}

/**
 * The selected block as ordered, clamped bounds. Dragging up or leftwards
 * leaves the raw pair inverted, and sorting or filtering under a live selection
 * can leave it pointing past the end of what is now on screen.
 */
function resolveRange({
  columnCount,
  rowCount,
  selection,
}: {
  columnCount: number;
  rowCount: number;
  selection: null | { anchor: CellPosition; focus: CellPosition };
}) {
  if (!selection || rowCount === 0 || columnCount === 0) {
    return null;
  }
  const { anchor, focus } = selection;
  const firstRow = Math.min(anchor.row, focus.row);
  const firstColumn = Math.min(anchor.column, focus.column);
  if (firstRow >= rowCount || firstColumn >= columnCount) {
    return null;
  }
  return {
    firstColumn,
    firstRow,
    lastColumn: Math.min(
      Math.max(anchor.column, focus.column),
      columnCount - 1,
    ),
    lastRow: Math.min(Math.max(anchor.row, focus.row), rowCount - 1),
  };
}
