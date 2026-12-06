import { FieldKeys } from "@/client/components/field-keys";
import {
  TOOLBAR_CONTROL_CLASSNAME,
  TOOLBAR_ICON_BUTTON_CLASSNAME,
} from "@/client/components/toolbar-control";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/client/components/ui/popover";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { cn } from "@/client/lib/utils";
import { Search, X } from "lucide-react";
import * as React from "react";

import type { FileSystemEntry } from "./file-system-types";
import { pluralKind, shortKind } from "./file-system-kinds";
import { FileSystemRowGlyph } from "./file-system-row-glyph";

// macOS Finder-style toolbar search: a field at the toolbar's end wherever it
// fits, and where it does not, a magnifying glass that opens it.
export function FileSystemSearchField({
  className,
  inputRef,
  isAlwaysOpen,
  isExpanded,
  kinds,
  offeredKinds,
  onExpandedChange,
  onFocusListing,
  onKindsChange,
  onLeave,
  onValueChange,
  placeholder,
  value,
}: {
  /** The open field's width in the toolbar. */
  className: string;
  inputRef: React.RefObject<HTMLInputElement | null>;
  /** Whether the field is shown whether asked for or not; otherwise a button until asked for. */
  isAlwaysOpen: boolean;
  /** Whether the field is asked for and has the keyboard. */
  isExpanded: boolean;
  /** The kinds the search narrows to, shown as tokens before the words. */
  kinds: readonly string[];
  /** The kinds the folder has, each with a row of it for its icon, offered under the field while it has no words. */
  offeredKinds: ReadonlyArray<{ kind: string; sample: FileSystemEntry }>;
  onExpandedChange: (isExpanded: boolean) => void;
  /** ↓ in a searched field with nothing offered: the keyboard goes to the results. */
  onFocusListing: () => void;
  onKindsChange: (kinds: readonly string[]) => void;
  /** Escape in the empty field: the keyboard goes back to the listing. */
  onLeave: () => void;
  onValueChange: (value: string) => void;
  placeholder: string;
  value: string;
}) {
  React.useEffect(() => {
    if (isExpanded) inputRef.current?.focus();
  }, [inputRef, isExpanded]);
  // Offered while the field is open and empty: the kinds not yet picked.
  // Shown on opening, put away by a pick so the rows it narrowed show, and
  // brought back by ↓ once nothing is searched; searched, ↓ goes to the rows.
  const [isOffering, setIsOffering] = React.useState(true);
  if (!isExpanded && !isOffering) setIsOffering(true);
  // Typed, the kinds a word of whose name starts with what is typed, as the
  // Finder offers a kind for the words typed.
  const typed = value.trim().toLowerCase();
  const suggestions = !isExpanded
    ? []
    : typed !== ""
      ? offeredKinds
          .map(({ kind }) => kind)
          .filter(
            (kind) =>
              !kinds.includes(kind) &&
              `${kind} ${pluralKind(kind)}`
                .toLowerCase()
                .split(/\s+/)
                .some((word) => word.startsWith(typed)),
          )
      : isOffering
        ? offeredKinds
            .filter(({ kind }) => !kinds.includes(kind))
            .map(({ kind }) => kind)
        : [];
  const sampleOf = (kind: string) =>
    offeredKinds.find((offered) => offered.kind === kind)?.sample;
  const kindGlyph = (kind: string) => {
    const sample = sampleOf(kind);
    return sample ? (
      <span className="flex size-4 shrink-0 items-center justify-center">
        <FileSystemRowGlyph entry={sample} />
      </span>
    ) : null;
  };
  const [highlight, setHighlight] = React.useState(-1);
  const highlighted =
    highlight >= 0 && highlight < suggestions.length ? highlight : -1;
  const pickKind = (kind: string) => {
    onKindsChange([...kinds, kind]);
    // What was typed to find the kind is put away with the pick.
    if (value !== "") onValueChange("");
    setHighlight(-1);
    setIsOffering(false);
  };
  const isSearched = value !== "" || kinds.length > 0;
  const input = (
    <div
      className={cn(
        TOOLBAR_CONTROL_CLASSNAME,
        "group/field relative flex min-w-0 flex-1 items-center gap-1 overflow-hidden pl-2 text-sm text-foreground transition-shadow outline-none focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-1 focus-within:ring-offset-background",
        // Room for the clear button only while it is there.
        isSearched ? "pr-6" : "pr-2",
      )}
    >
      <Search className="pointer-events-none size-3.5 shrink-0 text-muted-foreground" />
      {kinds.map((kind) => (
        <span
          className="flex h-5 min-w-0 shrink items-center gap-1 rounded-sm bg-foreground/10 pr-0.5 pl-1 text-xs"
          key={kind}
          title={kind}
        >
          {kindGlyph(kind)}
          {/* Several kinds are told apart by their icons alone, which the
              field has room for; the pill names them once it closes. */}
          {kinds.length > 1 ? null : (
            <span className="min-w-0 truncate">{shortKind(kind)}</span>
          )}
          <button
            aria-label={`Remove ${kind}`}
            className="flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground"
            onClick={() => onKindsChange(kinds.filter((each) => each !== kind))}
            // The field keeps the keyboard, so it stays open.
            onMouseDown={(event) => event.preventDefault()}
            type="button"
          >
            <X className="size-2.5" />
          </button>
        </span>
      ))}
      <input
        aria-label="Search files"
        className="h-full w-0 min-w-12 flex-1 rounded-[inherit] bg-transparent text-ellipsis outline-none placeholder:text-muted-foreground"
        onChange={(event) => onValueChange(event.target.value)}
        onKeyDown={(event) => {
          if (!isOffering && !isSearched && event.key === "ArrowDown") {
            event.preventDefault();
            setIsOffering(true);
            return;
          }
          if (suggestions.length > 0 && event.key === "ArrowDown") {
            event.preventDefault();
            setHighlight((highlighted + 1) % suggestions.length);
            return;
          }
          if (suggestions.length > 0 && event.key === "ArrowUp") {
            event.preventDefault();
            setHighlight(
              highlighted <= 0 ? suggestions.length - 1 : highlighted - 1,
            );
            return;
          }
          if (isSearched && event.key === "ArrowDown") {
            event.preventDefault();
            onFocusListing();
            return;
          }
          const picked = suggestions[highlighted];
          if (event.key === "Enter" && picked !== undefined) {
            event.preventDefault();
            pickKind(picked);
            return;
          }
          if (
            event.key === "Backspace" &&
            value === "" &&
            kinds.length > 0 &&
            event.currentTarget.selectionStart === 0
          ) {
            event.preventDefault();
            onKindsChange(kinds.slice(0, -1));
            return;
          }
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          if (value) {
            onValueChange("");
          } else {
            onExpandedChange(false);
            event.currentTarget.blur();
            onLeave();
          }
        }}
        onFocus={() => onExpandedChange(true)}
        placeholder={kinds.length > 0 ? "" : placeholder}
        ref={inputRef}
        role="searchbox"
        type="text"
        value={value}
      />
      {/* In line rather than over the field, so a long placeholder ends
          before the keys. */}
      {isSearched ? null : (
        <FieldKeys className="static shrink-0 translate-y-0" />
      )}
      {isSearched ? (
        <button
          aria-label="Clear search"
          className="absolute right-1 flex size-5 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => {
            onValueChange("");
            onKindsChange([]);
            inputRef.current?.focus();
          }}
          onMouseDown={(event) => event.preventDefault()}
          type="button"
        >
          <X className="size-3" />
        </button>
      ) : null}
    </div>
  );
  // What the search holds, said in the button it folds into.
  const searchedLabel = [kinds.map(shortKind).join(", "), value.trim()]
    .filter(Boolean)
    .join(" · ");
  // Where the field does not fit, a button until asked for; asked for, the
  // field, which folds back into the button, naming what it holds, once the
  // keyboard leaves it.
  if (!isAlwaysOpen && !isExpanded) {
    // Searched, the button says for what, so a folder showing less than it
    // has says why at a glance.
    return isSearched ? (
      <ToolbarTooltip label={`Search: ${searchedLabel}`}>
        <button
          className={cn(
            TOOLBAR_CONTROL_CLASSNAME,
            "flex max-w-32 min-w-0 shrink items-center gap-1.5 bg-primary/10 px-2 text-sm text-primary outline-none not-disabled:hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring dark:bg-primary/15 dark:not-disabled:hover:bg-primary/20",
          )}
          onClick={() => onExpandedChange(true)}
          type="button"
        >
          <Search className="size-3.5 shrink-0" />
          <span className="truncate">{searchedLabel}</span>
        </button>
      </ToolbarTooltip>
    ) : (
      <ToolbarTooltip chord="findInPage" label="Search">
        <button
          className={TOOLBAR_ICON_BUTTON_CLASSNAME}
          onClick={() => onExpandedChange(true)}
          type="button"
        >
          <Search className="size-4" />
        </button>
      </ToolbarTooltip>
    );
  }
  return (
    <Popover open={suggestions.length > 0}>
      <PopoverAnchor asChild>
        <div
          className={cn("flex max-w-full items-center", className)}
          onBlur={(event) => {
            if (
              !(
                event.relatedTarget instanceof Node &&
                event.currentTarget.contains(event.relatedTarget)
              )
            ) {
              onExpandedChange(false);
            }
          }}
        >
          {input}
        </div>
      </PopoverAnchor>
      {/* The kinds the folder has, picked with the arrows and Return or a
            click, while the keyboard stays in the field. */}
      <PopoverContent
        align="start"
        className="w-(--radix-popover-trigger-width) min-w-48 p-1"
        onOpenAutoFocus={(event) => event.preventDefault()}
        sideOffset={6}
      >
        <div className="px-2 pt-1 pb-1 text-xs text-muted-foreground">
          Show only
        </div>
        <div role="listbox" aria-label="Kinds">
          {suggestions.map((kind, at) => (
            <div
              aria-selected={at === highlighted}
              className={cn(
                "flex h-7 items-center gap-2 rounded-md px-2 text-sm",
                at === highlighted && "bg-accent",
              )}
              key={kind}
              onClick={() => pickKind(kind)}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setHighlight(at)}
              role="option"
            >
              {kindGlyph(kind)}
              {pluralKind(kind)}
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
