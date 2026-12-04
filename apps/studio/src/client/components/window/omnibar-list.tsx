import { cn } from "@/client/lib/utils";
import { ArrowSquareOutIcon } from "@phosphor-icons/react/ArrowSquareOut";
import { XIcon } from "@phosphor-icons/react/X";
import { type ReactNode } from "react";

import { ResultRow } from "./result-row";

/** One row under the address field: what the words in it could mean. */
export interface OmniRow {
  /** Muted after the name: where the row lives (a folder's name, an address, a project). */
  detail?: string | undefined;
  /** What to draw bold in `detail` and in `name`, as pairs of offsets, or null. */
  detailRanges?: null | number[];
  /** What the row ends with: when it was last visited or talked in. */
  ending?: ReactNode;
  /**
   * Takes what the row stands for off the person's history, where it can be:
   * a page visited and not kept as a bookmark. An X in place of `ending`
   * under the pointer or the arrows, and Shift-Delete, do it.
   */
  remove?: () => void;
  /**
   * What Shift-Return does in place of `run`: a page open in another tab
   * loads here, in the field's own tab.
   */
  runHere?: () => void;
  /**
   * What the field says while the row is picked with the arrows, and what Tab
   * writes into it to go on typing from there: a page's address, a folder's
   * path ending in a separator.
   */
  fill?: string;
  icon: ReactNode;
  /** What the row stands for, unique across the list: the key React keeps its element by. */
  id: string;
  /**
   * Whether the row puts the field away itself, once it knows it has gone
   * somewhere: a path is looked for first, and the words stay when nothing is
   * there.
   */
  leavesItself?: boolean;
  name: string;
  nameRanges?: null | number[];
  run: () => void;
}

/** The end of a row whose page is open in another tab, which the row goes to. */
export function SwitchToTabMark() {
  return (
    <span className="flex shrink-0 items-center gap-1 rounded-md bg-foreground/6 px-2 py-0.5 text-xs text-foreground/80">
      <ArrowSquareOutIcon className="size-3" />
      Switch to tab
    </span>
  );
}

/**
 * The rows under the address field, the one the arrows are on lit. A press
 * on a row must not take the caret first: the box would blur, the list
 * would go, and the click would land on nothing.
 */
export function OmniList({
  current,
  id,
  notice,
  onRemove,
  onRun,
  rows,
}: {
  current: number;
  id: string;
  /** What is said over the rows: why a path typed led nowhere. */
  notice?: ReactNode;
  onRemove: (row: OmniRow) => void;
  onRun: (row: OmniRow) => void;
  rows: OmniRow[];
}) {
  if (rows.length === 0 && !notice) {
    return null;
  }
  return (
    <div
      className="absolute inset-x-0 top-full z-20 mt-1.5 max-h-[calc(60vh/var(--app-zoom))] overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-float-lg scroll-fade-none"
      // A press on the tab strip puts the rows away rather than moving the
      // window (`globals.css`).
      data-no-window-drag
      id={id}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      role="listbox"
    >
      {notice ? (
        <p className="px-2.5 py-2 text-sm text-muted-foreground">{notice}</p>
      ) : null}
      {rows.map((row, index) => {
        const isLit = index === current;
        return (
          <div className="group/row relative" key={row.id}>
            <ResultRow
              icon={row.icon}
              id={`${id}-${index}`}
              isLit={isLit}
              name={row.name}
              nameRanges={row.nameRanges ?? null}
              onOpen={() => {
                onRun(row);
              }}
              ending={
                row.remove ? (
                  // The X takes the ending's place, which keeps its room.
                  <span
                    className={cn(
                      "flex shrink-0",
                      isLit ? "invisible" : "group-hover/row:invisible",
                    )}
                  >
                    {row.ending}
                  </span>
                ) : (
                  row.ending
                )
              }
              where={row.detail}
              whereRanges={row.detailRanges ?? null}
            />
            {row.remove ? (
              <button
                aria-label="Remove from History"
                className={cn(
                  "absolute top-1/2 right-2 size-5 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:bg-foreground/8 hover:text-foreground",
                  isLit ? "grid" : "hidden group-hover/row:grid",
                )}
                onClick={() => {
                  onRemove(row);
                }}
                // The caret stays in the field, as for a row.
                onPointerDown={(event) => {
                  event.preventDefault();
                }}
                tabIndex={-1}
                type="button"
              >
                <XIcon className="size-3.5" />
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
