import { FuzzyHighlight } from "@/client/components/fuzzy-highlight";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { cn } from "@/client/lib/utils";
import { type MouseEvent, type ReactNode } from "react";

import { type PageRow } from "./page-rows";

const MIDDLE_BUTTON = 1;

/**
 * A row of what typed words could open, under the address field and under a
 * new tab's box: its mark, its name, cut short first, and where it lives in
 * muted words, each with what the words matched in bold, and what it ends
 * with, such as when it was last visited, or a button of its own (Switch
 * to tab), which is why the row is no button itself. The lit row is
 * marked with the key that opens it; the pointer only tints a row, so Return
 * never opens one it happens to be over.
 */
export function ResultRow({
  ending,
  icon,
  id,
  isLit,
  name,
  nameRanges = null,
  onOpen,
  onOpenBehind,
  where,
  whereRanges = null,
}: {
  ending?: ReactNode;
  icon: ReactNode;
  id?: string;
  isLit: boolean;
  name: string;
  nameRanges?: null | number[];
  /** A press on the row, whose held keys say where it opens (`pickPlaceOf`). */
  onOpen: (event: MouseEvent) => void;
  /** A middle click on the row: it opens in a tab of its own, behind, as a browser's suggestion does. */
  onOpenBehind?: () => void;
  where?: string | undefined;
  whereRanges?: null | number[];
}) {
  return (
    <div
      aria-selected={isLit}
      className={cn(
        "flex h-9 w-full shrink-0 cursor-default items-center gap-2.5 rounded-lg px-2.5 text-left text-sm",
        isLit ? "bg-accent" : "hover:bg-accent/50",
      )}
      id={id}
      onAuxClick={(event) => {
        if (event.button !== MIDDLE_BUTTON || !onOpenBehind) {
          return;
        }
        event.preventDefault();
        onOpenBehind();
      }}
      onClick={onOpen}
      // The caret stays where the words are typed as a row is pressed.
      onPointerDown={(event) => {
        event.preventDefault();
      }}
      // The arrows move the lit row past the list's fold; the list follows,
      // so the row lit is the row seen.
      ref={(element) => {
        if (isLit) {
          element?.scrollIntoView({ block: "nearest" });
        }
      }}
      role="option"
      tabIndex={-1}
    >
      <span className="grid size-4 shrink-0 place-items-center text-muted-foreground">
        {icon}
      </span>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <span className="min-w-0 truncate">
          <FuzzyHighlight ranges={nameRanges} text={name} />
        </span>
        {where ? (
          <span className="max-w-[55%] shrink-0 truncate text-xs text-muted-foreground">
            <FuzzyHighlight ranges={whereRanges} text={where} />
          </span>
        ) : null}
      </span>
      {ending}
      {isLit && <ShortcutKeys accelerator="Enter" aria-hidden />}
    </div>
  );
}

/** A page's row in words: its title and its address, or its address alone. */
export function pageRowText(row: PageRow) {
  return row.title === ""
    ? { name: row.address, nameRanges: row.addressRanges }
    : {
        name: row.title,
        nameRanges: row.titleRanges,
        where: row.address,
        whereRanges: row.addressRanges,
      };
}
