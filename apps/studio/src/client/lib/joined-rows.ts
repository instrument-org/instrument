import { cn } from "@/client/lib/utils";

/** Whether the rows drawn directly above and below a selected row are selected with it. */
export type RowJoins = { above: boolean; below: boolean };

/**
 * How the row at `at` meets its neighbors in `rows`, which is everything
 * drawn in the list from top to bottom: a heading or a note between two
 * selected rows is in it too, and keeps them apart.
 */
export function rowJoins<Row extends object>(
  rows: readonly Row[],
  at: number,
  isSelected: (row: Row) => boolean,
): RowJoins {
  const isSelectedAt = (index: number) => {
    const row = rows[index];
    return row !== undefined && isSelected(row);
  };
  const isIn = isSelectedAt(at);
  return {
    above: isIn && isSelectedAt(at - 1),
    below: isIn && isSelectedAt(at + 1),
  };
}

/**
 * Draws a selected row as part of the run of selected rows it is in: one
 * block, square where two rows meet, with a faint rule between them, as the
 * Finder draws several selected files (`row-join-rule` in `globals.css`).
 */
export function joinedRowClassName(joins: RowJoins) {
  return cn(
    joins.above && "rounded-t-none",
    joins.below && "rounded-b-none row-join-rule",
  );
}
