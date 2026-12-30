import { MenuScrollArea } from "@/client/components/ui/menu-scroll-area";
import { PopoverContent } from "@/client/components/ui/popover";
import { cn } from "@/client/lib/utils";
import { XIcon } from "@phosphor-icons/react/X";
import { type MouseEvent, type ReactNode } from "react";

import { type OpenAsk, type PickPlace } from "./open-ask";
import { ResultRow } from "./result-row";
import { PickPlaceLabel, SwitchToTabButton } from "./switch-to-tab";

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
   * Opens what the row stands for where a held key asks (`pickAskOf`): a new
   * tab with the command key, a window of its own with Shift. A row with
   * none opens in place whatever is held.
   */
  openWith?: (ask: OpenAsk) => void;
  /**
   * Goes to the other tab of this window that the row's page is open in,
   * which its Switch to tab button does; `run` still opens it in place.
   */
  switchTo?: () => void;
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

/**
 * The rows under the address field, the one the arrows are on lit. A press
 * on a row must not take the caret first: the box would blur, the list
 * would go, and the click would land on nothing. While a held key sends a
 * pick elsewhere (`held`), the lit row that can go there says where.
 */
export function OmniList({
  current,
  held,
  id,
  isSwitchKeyed,
  notice,
  onRemove,
  onRun,
  onRunBehind,
  onSwitch,
  rows,
}: {
  current: number;
  /** Where a pick made now would go by the keys held (`useHeldPickPlace`). */
  held: PickPlace;
  id: string;
  /** Whether Tab has moved the keyboard onto the lit row's Switch to tab button. */
  isSwitchKeyed: boolean;
  /** What is said over the rows: why a path typed led nowhere. */
  notice?: ReactNode;
  onRemove: (row: OmniRow) => void;
  /** A press on a row, whose held keys say where it opens. */
  onRun: (row: OmniRow, event: MouseEvent) => void;
  /** A middle click on a row. */
  onRunBehind: (row: OmniRow) => void;
  /** A press on a row's Switch to tab button. */
  onSwitch: (row: OmniRow, event: MouseEvent) => void;
  rows: OmniRow[];
}) {
  if (rows.length === 0 && !notice) {
    return null;
  }
  return (
    // A popover, drawn over the window's pages: a page is drawn on the body
    // above the tab's own tree (`browser-pool.ts`), so rows drawn in that
    // tree would go under it whatever their z-index.
    <PopoverContent
      align="start"
      className="flex w-(--radix-popper-anchor-width) flex-col p-0 shadow-float-lg"
      // A press on the tab strip puts the rows away rather than moving the
      // window (`globals.css`).
      data-no-window-drag
      id={id}
      maxHeight="60vh"
      // The keyboard stays in the field, which reads the arrows and Escape.
      onCloseAutoFocus={(event) => {
        event.preventDefault();
      }}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
      }}
      role="listbox"
      sideOffset={6}
    >
      <MenuScrollArea>
        {notice ? (
          <p className="px-2.5 py-2 text-sm text-muted-foreground">{notice}</p>
        ) : null}
        {rows.map((row, index) => {
          const isLit = index === current;
          const ending =
            isLit && held !== "here" && row.openWith ? (
              <PickPlaceLabel place={held} />
            ) : row.switchTo ? (
              <SwitchToTabButton
                isKeyed={isLit && isSwitchKeyed}
                isLit={isLit}
                onPress={(event) => {
                  onSwitch(row, event);
                }}
              />
            ) : (
              row.ending
            );
          return (
            <div className="group/row relative" key={row.id}>
              <ResultRow
                icon={row.icon}
                id={`${id}-${index}`}
                isLit={isLit}
                name={row.name}
                nameRanges={row.nameRanges ?? null}
                onOpen={(event) => {
                  onRun(row, event);
                }}
                onOpenBehind={() => {
                  onRunBehind(row);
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
                      {ending}
                    </span>
                  ) : (
                    ending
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
      </MenuScrollArea>
    </PopoverContent>
  );
}
