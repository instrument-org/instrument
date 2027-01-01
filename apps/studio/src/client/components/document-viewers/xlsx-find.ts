import { logger } from "@/client/lib/logger";
import { type XlsxViewerController } from "@extend-ai/react-xlsx";
import { sleep } from "radashi";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { cellName } from "./xlsx-formulas";

/** Rows read at a time, between which the window goes on answering. */
const ROWS_AT_A_TIME = 1000;

/** Cells marked on a sheet at once: each is an element over the grid. */
const MOST_MARKED = 1000;

/** A cell by its place in the workbook, its sheet by position. */
export interface FoundCell {
  col: number;
  row: number;
  sheet: number;
}

/** What a workbook's search stands on, which outlives the workbook a save replaces. */
export interface XlsxSearch {
  /** Where to look from: the match on show, or where the search began. */
  at: FoundCell | null;
  query: string;
}

type CellText = FoundCell & { text: string };
interface SheetRow {
  cells: {
    col: number;
    formula?: string;
    isMergedSecondary?: boolean;
    value: string;
  }[];
  index: number;
}

/** The engine's own way to read rows, which its types leave out for `iterateRows`, which it doesn't have. */
interface ReadableSheet {
  free: () => void;
  getRowsBatch: (
    start: number,
    count: number,
    options: Record<string, boolean>,
  ) => SheetRow[];
}

/** The cells whose shown text has `query` in it, whatever its case, in reading order through the sheets. */
function findCells(cells: readonly CellText[], query: string): FoundCell[] {
  const needle = query.toLowerCase();
  return needle === ""
    ? []
    : cells
        .filter(({ text }) => text.includes(needle))
        .map(({ col, row, sheet }) => ({ col, row, sheet }));
}

/** The match at a cell or the next one after it, starting over at the top past the last. */
function matchFrom(matches: readonly FoundCell[], at: FoundCell) {
  return Math.max(
    matches.findIndex((match) => inOrder(at, match) <= 0),
    0,
  );
}

const inOrder = (a: FoundCell, b: FoundCell) =>
  a.sheet - b.sheet || a.row - b.row || a.col - b.col;

/**
 * Every cell of the workbook that shows something, in lower case. The library
 * has no search and keeps only the rows near the view, so every row is read:
 * from the parse worker, or from the workbook itself where it is open to edit.
 */
async function readCells(
  controller: XlsxViewerController,
  signal: AbortSignal,
): Promise<CellText[]> {
  const found: CellText[] = [];
  for (const [sheet, data] of controller.sheets.entries()) {
    const hiddenRows = new Set(data.hiddenRows);
    const hiddenCols = new Set(data.hiddenCols);
    for await (const rows of rowsOf(controller, data)) {
      signal.throwIfAborted();
      for (const { cells, index: row } of rows) {
        if (hiddenRows.has(row)) {
          continue;
        }
        for (const { col, formula, isMergedSecondary, value } of cells) {
          if (value === "" || isMergedSecondary || hiddenCols.has(col)) {
            continue;
          }
          // The grid shows what the file last said where a formula can't be
          // calculated here.
          const text =
            formula && value.startsWith("#")
              ? (data.cachedFormulaValues[cellName(row, col)] ?? value)
              : value;
          found.push({ col, row, sheet, text: text.toLowerCase() });
        }
      }
    }
  }
  return found;
}

/** A sheet's rows, a batch at a time. */
async function* rowsOf(
  { getRowsBatchAsync, workbook }: XlsxViewerController,
  { maxUsedRow, workbookSheetIndex }: XlsxViewerController["sheets"][number],
): AsyncGenerator<SheetRow[]> {
  const worksheet = getRowsBatchAsync
    ? null
    : (workbook?.getSheet(workbookSheetIndex) as unknown as ReadableSheet);
  try {
    for (let start = 0; start <= maxUsedRow; start += ROWS_AT_A_TIME) {
      const count = Math.min(ROWS_AT_A_TIME, maxUsedRow - start + 1);
      if (getRowsBatchAsync) {
        // The library passes the engine's rows on without their type.
        yield ((await getRowsBatchAsync(workbookSheetIndex, start, count)) ??
          []) as SheetRow[];
      } else if (worksheet) {
        yield worksheet.getRowsBatch(start, count, {
          includeFormulas: true,
          includeMergeInfo: true,
          skipEmptyValues: true,
          useFormattedValues: true,
        });
        await sleep(0);
      }
    }
  } finally {
    worksheet?.free();
  }
}

/**
 * Finds text in every sheet of a workbook: each match is marked, and the one
 * gone to is selected and scrolled to, on its own sheet.
 */
export function useXlsxFind({
  controller,
  search,
  setSearch,
  shownRef,
}: {
  controller: XlsxViewerController;
  search: XlsxSearch;
  setSearch: (search: XlsxSearch) => void;
  /** The match last gone to, kept through a save so it isn't gone to again. */
  shownRef: { current: string };
}) {
  const { activeSheetIndex, isLoading, revision } = controller;
  const { at, query } = search;
  const isSearched = query !== "";
  const [cells, setCells] = useState<CellText[] | null>(null);

  const read = useEffectEvent((signal: AbortSignal) =>
    readCells(controller, signal),
  );
  useEffect(() => {
    if (!isSearched || isLoading) {
      return;
    }
    const reading = new AbortController();
    read(reading.signal).then(setCells, (error: unknown) => {
      if (!reading.signal.aborted) {
        logger.error("Reading the workbook for a search failed", error);
        setCells([]);
      }
    });
    return () => {
      reading.abort();
    };
  }, [isLoading, isSearched, revision]);

  const matches = findCells(cells ?? [], query);
  const active = at ? matchFrom(matches, at) : 0;
  const current = matches[active];
  const currentKey = current
    ? JSON.stringify([query, current.sheet, current.row, current.col])
    : "";

  const isMarkedRef = useRef(false);
  const mark = useEffectEvent(() => {
    if (!current) {
      shownRef.current = "";
      if (isMarkedRef.current) {
        isMarkedRef.current = false;
        controller.clearHighlightedRanges();
      }
      return;
    }
    const isShown = shownRef.current === currentKey;
    const onSheet = matches.filter(({ sheet }) => sheet === activeSheetIndex);
    const middle =
      current.sheet === activeSheetIndex ? onSheet.indexOf(current) : 0;
    const from = Math.max(0, middle - MOST_MARKED / 2);
    isMarkedRef.current = true;
    // The current one first, which is how the style below tells it apart.
    controller.highlightRanges(
      [
        current,
        ...onSheet
          .slice(from, from + MOST_MARKED)
          .filter((match) => match !== current),
      ].map((match) => reference(controller, match)),
      { autoScroll: !isShown },
    );
    // Its sheet is on show a render later, which runs this again.
    if (!isShown && current.sheet === activeSheetIndex) {
      shownRef.current = currentKey;
      controller.selectCell({ col: current.col, row: current.row });
    }
  });
  useEffect(() => {
    if (!isLoading) {
      mark();
    }
  }, [activeSheetIndex, cells, currentKey, isLoading]);

  return {
    activeMatch: active,
    isReading: isSearched && cells === null,
    matchCount: matches.length,
    onQueryChange: (next: string) => {
      if (next === "") {
        // Read afresh by the next search, and not held until then.
        setCells(null);
      }
      setSearch({
        at:
          next === ""
            ? null
            : (current ?? at ?? { col: 0, row: 0, sheet: activeSheetIndex }),
        query: next,
      });
    },
    step: (by: -1 | 1) => {
      const next = matches.at((active + by) % matches.length);
      if (next) {
        setSearch({ at: next, query });
      }
    },
  };
}

function reference(
  { sheets }: XlsxViewerController,
  { col, row, sheet }: FoundCell,
) {
  const name = sheets[sheet]?.name.replaceAll("'", "''") ?? "";
  return `'${name}'!${cellName(row, col)}`;
}
