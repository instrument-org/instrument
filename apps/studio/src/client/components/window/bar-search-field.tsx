import { FieldKeys } from "@/client/components/field-keys";
import {
  TOOLBAR_FIELD_CLASSNAME,
  TOOLBAR_ICON_BUTTON_CLASSNAME,
} from "@/client/components/toolbar-control";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { useFindTarget } from "@/client/hooks/use-find-target";
import { leaveField } from "@/client/lib/keyboard-home";
import { cn } from "@/client/lib/utils";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { XIcon } from "@phosphor-icons/react/X";
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";

import { SEARCH_BUTTON_FOLD, SEARCH_FIELD_FOLD } from "./tab-row-folds";

/**
 * A page's search on its tab's bar, at the bar's end (`InRow` puts it there):
 * the bar's field with ⌘F, which ⌘F opens while the keyboard is in the page
 * around `anchor`. A narrow row folds it to its icon until asked for; asked
 * for, by ⌘F or the icon, it opens in the same place, and folds again once
 * the keyboard leaves it empty.
 */
export function BarSearchField({
  anchor,
  autoFocus = false,
  label,
  onChange,
  onSubmit,
  placeholder,
  value,
}: {
  /** The page the search belongs to, where ⌘F reaches it. */
  anchor: RefObject<Element | null>;
  /** Whether the field takes the keyboard as the page comes up. */
  autoFocus?: boolean;
  /** The name a screen reader gives the field; the placeholder when left out. */
  label?: string;
  onChange: (value: string) => void;
  /** Return in the field. */
  onSubmit?: () => void;
  placeholder: string;
  value: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isAsked, setIsAsked] = useState(false);
  const isOpen = isAsked || value !== "";
  // Asked for while folded, the field is drawn first and takes the keyboard
  // once it is. Counts the asks, so each one focuses the field.
  const [asks, setAsks] = useState(0);
  useEffect(() => {
    if (asks === 0) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [asks]);
  const ask = () => {
    setIsAsked(true);
    setAsks((count) => count + 1);
  };
  useFindTarget({ anchor, openFind: ask });
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && onSubmit) {
      event.preventDefault();
      onSubmit();
      return;
    }
    if (event.key !== "Escape") return;
    // The words first, then the keyboard leaves the field.
    event.preventDefault();
    event.stopPropagation();
    if (value === "") {
      leaveField(event.currentTarget);
    } else {
      onChange("");
    }
  };
  return (
    <>
      <div
        className={cn(
          TOOLBAR_FIELD_CLASSNAME,
          "group/field relative flex w-56 min-w-24 shrink items-center gap-1.5 pl-2 text-[13px] text-foreground",
          value === "" ? "pr-2" : "pr-6",
          !isOpen && SEARCH_FIELD_FOLD,
        )}
      >
        <MagnifyingGlassIcon className="pointer-events-none size-3.5 shrink-0 text-muted-foreground" />
        <input
          aria-label={label ?? placeholder}
          autoFocus={autoFocus}
          className="h-full w-0 min-w-12 flex-1 bg-transparent text-ellipsis outline-none placeholder:text-muted-foreground"
          onBlur={() => {
            setIsAsked(false);
          }}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          onFocus={() => {
            setIsAsked(true);
          }}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          ref={inputRef}
          type="text"
          value={value}
        />
        {value === "" ? (
          <FieldKeys className="static shrink-0 translate-y-0" />
        ) : (
          <button
            aria-label="Clear search"
            className="absolute right-1 grid size-5 place-items-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => {
              onChange("");
              inputRef.current?.focus();
            }}
            onMouseDown={(event) => {
              event.preventDefault();
            }}
            type="button"
          >
            <XIcon className="size-3" />
          </button>
        )}
      </div>
      {isOpen ? null : (
        <ToolbarTooltip chord="findInPage" label="Search">
          <button
            aria-label="Search"
            className={cn(TOOLBAR_ICON_BUTTON_CLASSNAME, SEARCH_BUTTON_FOLD)}
            onClick={ask}
            type="button"
          >
            <MagnifyingGlassIcon className="size-4" />
          </button>
        </ToolbarTooltip>
      )}
    </>
  );
}
