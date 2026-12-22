import { FieldKeys } from "@/client/components/field-keys";
import { Button } from "@/client/components/ui/button";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/client/components/ui/popover";
import { leaveField } from "@/client/lib/keyboard-home";
import { noResultsFor } from "@/client/lib/no-results";
import { cn, osConventions } from "@/client/lib/utils";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { XIcon } from "@phosphor-icons/react/X";
import { type ReactNode, type Ref, useId, useState } from "react";

/**
 * What a list searched down to nothing shows: `noResultsFor`'s line, and
 * Clear search, which empties the search as the field's x does.
 */
export function NoSearchResults({
  className,
  onClear,
  words,
}: {
  className?: string;
  onClear: () => void;
  /** What was searched for. */
  words: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-3 text-center text-sm text-muted-foreground",
        className,
      )}
    >
      <p className="max-w-80 break-words">{noResultsFor(words)}</p>
      <Button onClick={onClear} size="sm" variant="outline">
        Clear search
      </Button>
    </div>
  );
}

/** A mark the search can narrow by, as it is offered and as its token reads. */
export interface SearchToken<T extends string> {
  icon: ReactNode;
  id: T;
  label: string;
}

/**
 * The search as a field beside the view button, the way mail puts it: it
 * narrows the list as it is typed into, and an x or Escape empties it. A
 * field with its glass at the left and the view it reads named in its
 * placeholder. Nothing here takes focus on its own.
 *
 * Given tokens, clicking into the empty field offers them under it, the way
 * Files offers a folder's kinds: a pick stands in the field ahead of the
 * words, its x or a Backspace at the field's start takes it away, and the
 * words typed after it search within it. Arrows and Return pick from the
 * offer while the keyboard stays in the field.
 */
export function SearchField<T extends string>({
  chord,
  className,
  inputRef,
  label,
  offered = [],
  onChange,
  onFocusChange,
  onTokensChange,
  onEscapeEmpty,
  placeholder,
  tokens = [],
  value,
}: {
  /** The shortcut that puts the keyboard here, whose keys the empty field shows. */
  chord?: "findInPage" | "searchChats";
  /** The field's own box, where a list lines it up with its rows. */
  className?: string;
  inputRef?: Ref<HTMLInputElement>;
  /** The name a screen reader gives the field; the placeholder when left out. */
  label?: string;
  /** The tokens there are any of in this view, offered under the field while it is empty. */
  offered?: SearchToken<T>[];
  onChange: (value: string) => void;
  /** Told when the field takes focus and when it lets it go. */
  onFocusChange?: (isFocused: boolean) => void;
  onTokensChange?: (tokens: T[]) => void;
  /** Escape in the field once it holds nothing, in place of the keyboard leaving it. */
  onEscapeEmpty?: () => void;
  placeholder: string;
  /** The tokens standing in the field, in the order they were picked. */
  tokens?: SearchToken<T>[];
  value: string;
}) {
  const listId = useId();
  const [isFocused, setFocused] = useState(false);
  // Put away by a pick, so the rows it narrowed show, and brought back by ↓.
  const [isOffering, setOffering] = useState(true);
  const [highlight, setHighlight] = useState(-1);
  if (!isFocused && !isOffering) {
    setOffering(true);
  }
  const picked = tokens.map((token) => token.id);
  const suggestions =
    isFocused && isOffering && value === ""
      ? offered.filter((token) => !picked.includes(token.id))
      : [];
  const highlighted =
    highlight >= 0 && highlight < suggestions.length ? highlight : -1;
  const pick = (id: T) => {
    onTokensChange?.([...picked, id]);
    setHighlight(-1);
    setOffering(false);
  };
  const isSearched = value !== "" || tokens.length > 0;
  return (
    <Popover open={suggestions.length > 0}>
      <PopoverAnchor asChild>
        <div
          className={cn(
            "group/field @container/search relative flex h-9 min-w-0 flex-1 items-center gap-1 rounded-lg border border-transparent pl-8 text-sm",
            isSearched ? "pr-7" : "pr-3",
            // A faint well at rest that darkens a touch under the pointer,
            // and the raised white field once it is typed into.
            "bg-foreground/4 hover:bg-foreground/6",
            "focus-within:border-input focus-within:bg-background focus-within:shadow-sm focus-within:hover:bg-background",
            "dark:focus-within:bg-input/30",
            className,
          )}
        >
          <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
          {tokens.map((token) => (
            <span
              className="flex h-6 shrink-0 items-center gap-1 rounded-md bg-foreground/8 pr-0.5 pl-1.5 text-xs font-medium"
              data-search-token={token.id}
              key={token.id}
            >
              <span className="flex size-3.5 items-center justify-center [&_svg]:size-3.5">
                {token.icon}
              </span>
              {token.label}
              <button
                aria-label={`Remove ${token.label}`}
                className="grid size-4 place-items-center rounded-sm text-muted-foreground hover:text-foreground"
                onClick={() => {
                  onTokensChange?.(picked.filter((id) => id !== token.id));
                }}
                // The field keeps the keyboard.
                onMouseDown={(event) => {
                  event.preventDefault();
                }}
                type="button"
              >
                <XIcon className="size-2.5" weight="bold" />
              </button>
            </span>
          ))}
          <input
            aria-activedescendant={
              highlighted >= 0 ? `${listId}-${highlighted}` : undefined
            }
            aria-autocomplete="list"
            aria-controls={suggestions.length > 0 ? listId : undefined}
            aria-expanded={suggestions.length > 0}
            aria-label={label ?? placeholder}
            role="combobox"
            className="h-full w-0 min-w-12 flex-1 bg-transparent text-ellipsis outline-hidden placeholder:text-muted-foreground"
            onBlur={() => {
              setFocused(false);
              onFocusChange?.(false);
            }}
            onChange={(event) => {
              onChange(event.target.value);
            }}
            onFocus={() => {
              setFocused(true);
              onFocusChange?.(true);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) {
                return;
              }
              if (!isOffering && value === "" && event.key === "ArrowDown") {
                event.preventDefault();
                setOffering(true);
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
              const chosen = suggestions[highlighted];
              if (event.key === "Enter" && chosen !== undefined) {
                event.preventDefault();
                pick(chosen.id);
                return;
              }
              if (
                event.key === "Backspace" &&
                value === "" &&
                picked.length > 0 &&
                event.currentTarget.selectionStart === 0
              ) {
                event.preventDefault();
                onTokensChange?.(picked.slice(0, -1));
                return;
              }
              if (event.key !== "Escape") {
                return;
              }
              // Emptied a step at a time: the words, then the tokens, then
              // the keyboard leaves the field, or `onEscapeEmpty`.
              event.preventDefault();
              event.stopPropagation();
              if (value !== "") {
                onChange("");
              } else if (tokens.length > 0) {
                onTokensChange?.([]);
              } else if (onEscapeEmpty) {
                onEscapeEmpty();
              } else {
                leaveField(event.currentTarget);
              }
            }}
            placeholder={tokens.length > 0 ? "" : placeholder}
            ref={inputRef}
            type="text"
            value={value}
          />
          {/* A field too narrow for its placeholder and the keys keeps the
              placeholder; off the Mac the keys are words. */}
          {chord && !isSearched && (
            <FieldKeys
              chord={chord}
              className={
                osConventions().keyJoiner === ""
                  ? "hidden @min-[176px]/search:flex"
                  : "hidden @min-[240px]/search:flex"
              }
            />
          )}
          {isSearched && (
            <button
              aria-label="Clear search"
              className="absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:text-foreground"
              onClick={() => {
                onChange("");
                onTokensChange?.([]);
              }}
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              type="button"
            >
              <XIcon className="size-2.5" weight="bold" />
            </button>
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        className="w-[calc(var(--radix-popover-trigger-width)/var(--content-zoom))] min-w-48 p-1"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
        }}
        sideOffset={6}
      >
        <div className="px-2 pt-1 pb-1 text-xs text-muted-foreground">
          Show only
        </div>
        <div aria-label="Show only" id={listId} role="listbox">
          {suggestions.map((token, at) => (
            <div
              aria-selected={at === highlighted}
              id={`${listId}-${at}`}
              className={cn(
                "flex h-8 items-center gap-2 rounded-md px-2 text-sm [&_svg]:size-4",
                at === highlighted && "bg-accent",
              )}
              key={token.id}
              onClick={() => {
                pick(token.id);
              }}
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onMouseEnter={() => {
                setHighlight(at);
              }}
              role="option"
            >
              {token.icon}
              {token.label}
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
