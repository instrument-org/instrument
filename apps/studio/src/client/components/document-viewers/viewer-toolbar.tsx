import { FieldKeys } from "@/client/components/field-keys";
import {
  TOOLBAR_FIELD_CLASSNAME,
  TOOLBAR_ICON_BUTTON_CLASSNAME,
} from "@/client/components/toolbar-control";
import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { useFindTarget } from "@/client/hooks/use-find-target";
import { displayLocale } from "@/client/lib/display-locale";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { leaveField } from "@/client/lib/keyboard-home";
import {
  type PictureChord,
  setViewerZoomKeys,
} from "@/client/lib/picture-keys";
import { cn } from "@/client/lib/utils";
import { MAX_ZOOM, MIN_ZOOM } from "@/client/lib/zoom-levels";
import { WINDOW_MENU_SHORTCUTS } from "@/shared/window-shortcuts";
import { steppedZoom } from "@/shared/zoom";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CaretLeftIcon } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { CaretUpIcon } from "@phosphor-icons/react/CaretUp";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import { MinusIcon } from "@phosphor-icons/react/Minus";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import { ThumbnailsIcon } from "../icons/thumbnails-icon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { ZoomLevelItems } from "../zoom-controls";

// The row folds against its own width, search first: below 32rem the search
// field is its icon, and below 24rem zoom is its percentage with a menu.
// Each class names its width in full, since Tailwind reads class names from
// the source as written.

/** Words in the row: a count, and a table's name before it. */
const ROW_WORDS_CLASSNAME =
  "min-w-0 truncate px-1 text-[13px] whitespace-nowrap text-muted-foreground tabular-nums";

/**
 * The row over a file, on the ground of the bar above it with no line
 * between, in the bar's shapes: 28px plain icons, and the field's box for a
 * number, a percentage or a search. Left is where you are in the file (the
 * thumbnails, the page, a count), then `ViewerToolbarSpacer`, then what you do
 * to the view: zoom, actions, and a search last.
 *
 * Declares a container so the controls inside fold against the row's own
 * width. A side is resizable and the window is zoomable, so a viewport
 * breakpoint would be measuring the wrong thing.
 *
 * `data-viewer-toolbar` is what a file's thumbnail hides it by.
 */
export function ViewerToolbar({ children }: { children: ReactNode }) {
  const ends = use(ViewerRowEnds);
  const claim = ends?.claim;
  useLayoutEffect(() => claim?.(), [claim]);
  return (
    <div
      className="@container/viewer-toolbar relative flex h-10 shrink-0 items-center gap-1.5 bg-card px-1.5 select-none in-data-headless:bg-background"
      data-viewer-toolbar=""
    >
      {ends ? (
        <>
          {ends.lead}
          {/* The row's controls fold against what the ends leave them, which
              is never less than their folded width: the name gives way
              first. */}
          <div className="@container/viewer-toolbar relative flex min-w-46 flex-1 items-center gap-1.5 bg-inherit">
            {children}
          </div>
          {ends.trail}
        </>
      ) : (
        children
      )}
    </div>
  );
}

/**
 * What a surface showing a file in one row puts at the ends of the viewer's
 * row: where the file is first (`lead`), and its own buttons last (`trail`).
 * A row drawn under it calls `claim` while it is up, so the surface draws a
 * row of its own around the ends while the viewer has none.
 */
export const ViewerRowEnds = createContext<null | {
  claim: () => () => void;
  lead: ReactNode;
  trail: ReactNode;
}>(null);

export function ViewerToolbarSpacer() {
  return <div className="flex-1" />;
}

/** Words at the row's start saying how much the file has: "12 cells". */
export function ViewerCount({ children }: { children: ReactNode }) {
  return <span className={ROW_WORDS_CLASSNAME}>{children}</span>;
}

/**
 * How many rows a table has, leading its row: "3 rows", or "2 of 3 rows"
 * while a filter hides some (`shown`), after the table's name where it has one.
 */
export function ViewerRowCount({
  note,
  shown,
  title,
  total,
}: {
  note?: string;
  shown?: number;
  title?: string;
  total: number;
}) {
  return (
    <ViewerCount>
      {title && <span className="text-foreground">{title}</span>}
      {title && " · "}
      {shown === undefined
        ? total.toLocaleString(displayLocale)
        : `${shown.toLocaleString(displayLocale)} of ${total.toLocaleString(displayLocale)}`}{" "}
      {total === 1 ? "row" : "rows"}
      {note ? ` (${note})` : ""}
    </ViewerCount>
  );
}

export function ViewerRailToggle({
  onToggle,
  open,
  shows = "thumbnails",
}: {
  onToggle: () => void;
  open: boolean;
  /** What is in the rail. */
  shows?: "contents" | "thumbnails";
}) {
  // A file shown in one row (`ViewerRowEnds`) is a glance, which leaves the
  // row's room to the page, zoom and search.
  if (use(ViewerRowEnds)) {
    return null;
  }
  return (
    <ToolbarTooltip label={open ? `Hide ${shows}` : `Show ${shows}`}>
      <button
        aria-pressed={open}
        className={cn(
          TOOLBAR_ICON_BUTTON_CLASSNAME,
          "aria-pressed:bg-foreground/8 aria-pressed:text-foreground",
        )}
        onClick={onToggle}
        type="button"
      >
        <ThumbnailsIcon className="size-4" />
      </button>
    </ToolbarTooltip>
  );
}

/** An action or a switch of the row's own, `isOn` for one that shows or hides something. */
export function ViewerToolbarButton({
  children,
  isOn,
  label,
  onClick,
}: {
  children: ReactNode;
  isOn?: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <ToolbarTooltip label={label}>
      <button
        aria-pressed={isOn}
        className={cn(
          TOOLBAR_ICON_BUTTON_CLASSNAME,
          "aria-pressed:bg-foreground/8 aria-pressed:text-foreground",
        )}
        onClick={onClick}
        type="button"
      >
        {children}
      </button>
    </ToolbarTooltip>
  );
}

/**
 * Page or slide navigation. The number is an input rather than a label so a
 * jump to page 200 does not mean 200 clicks; it stays a controlled string
 * while focused so a partially typed number is not clamped mid-keystroke.
 */
export function ViewerPageControl({
  count,
  label = "page",
  onPageChange,
  page,
}: {
  count: number;
  label?: string;
  onPageChange: (page: number) => void;
  page: number;
}) {
  const [draft, setDraft] = useState<null | string>(null);

  const commit = (value: string) => {
    const parsed = Number.parseInt(value, 10);
    if (Number.isFinite(parsed)) {
      const target = Math.min(Math.max(parsed, 1), count);
      // Only navigate when the number actually changed. Blur commits whatever
      // the field holds, and the field holds the current page until something
      // is typed, so clicking the box and clicking away would otherwise
      // re-navigate to the page already on screen. Every host answers that by
      // scrolling to the top of it, taking the reader off the line they were
      // on.
      if (target !== page) {
        onPageChange(target);
      }
    }
    setDraft(null);
  };

  return (
    <div className="flex items-center gap-0.5">
      <ToolbarTooltip label={`Previous ${label}`}>
        <button
          className={cn(
            TOOLBAR_ICON_BUTTON_CLASSNAME,
            "@max-[360px]/viewer-toolbar:hidden",
          )}
          disabled={page <= 1}
          onClick={() => {
            onPageChange(page - 1);
          }}
          type="button"
        >
          <CaretLeftIcon className="size-4" />
        </button>
      </ToolbarTooltip>
      <input
        aria-label={`Current ${label}`}
        className={cn(
          TOOLBAR_FIELD_CLASSNAME,
          "w-10 px-1 text-center text-[13px] text-foreground tabular-nums outline-none",
        )}
        inputMode="numeric"
        onBlur={(event) => {
          commit(event.target.value);
        }}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) {
            return;
          }
          if (event.key === "Enter") {
            commit(event.currentTarget.value);
            event.currentTarget.blur();
          }
          if (event.key === "Escape") {
            // Put the current page back before blurring rather than only
            // dropping the draft: blur commits whatever the field holds, and
            // React has not re-rendered by the time it fires, so the abandoned
            // number would be the thing committed.
            event.currentTarget.value = String(page);
            setDraft(null);
            event.currentTarget.blur();
          }
        }}
        value={draft ?? String(page)}
      />
      <span className="px-1 text-[13px] whitespace-nowrap text-muted-foreground tabular-nums">
        / {count}
      </span>
      <ToolbarTooltip label={`Next ${label}`}>
        <button
          className={cn(
            TOOLBAR_ICON_BUTTON_CLASSNAME,
            "@max-[360px]/viewer-toolbar:hidden",
          )}
          disabled={page >= count}
          onClick={() => {
            onPageChange(page + 1);
          }}
          type="button"
        >
          <CaretRightIcon className="size-4" />
        </button>
      </ToolbarTooltip>
    </div>
  );
}

/**
 * − [n%] +, the percentage opening a menu of fixed levels. Folded, it is the
 * percentage alone with a caret, and its menu leads with Zoom In and Zoom
 * Out. `onFit` is optional because not every format has a meaningful
 * fit-to-width (a spreadsheet does not).
 *
 * `min`/`max` default to the range the level menu offers; a format whose engine
 * clamps to its own range passes that instead, so the steps stop where the
 * document actually stops.
 *
 * `isFit` marks fit-width as the current selection. Fit is a mode that survives
 * container resizes, not a one-off jump to a level, so the menu has to show
 * which of the two the document is on; the readout stays a percentage because
 * that is still what a step would move from.
 */
export function ViewerZoomControl({
  isFit = false,
  max = MAX_ZOOM,
  min = MIN_ZOOM,
  onFit,
  onZoomChange,
  zoom,
}: {
  isFit?: boolean;
  max?: number;
  min?: number;
  onFit?: () => void;
  onZoomChange: (zoom: number) => void;
  zoom: number;
}) {
  const zoomIn = () => {
    onZoomChange(steppedZoom({ direction: "in", factor: zoom, max, min }));
  };
  const zoomOut = () => {
    onZoomChange(steppedZoom({ direction: "out", factor: zoom, max, min }));
  };
  // ⌘+ and ⌘- step as the buttons do, and ⌘0 goes back to how the document
  // opened: fit to width where it fits, else 100%.
  const runChord = useRef<(chord: PictureChord) => void>(undefined);
  useEffect(() => {
    runChord.current = (chord) => {
      if (chord === "zoomIn") {
        zoomIn();
      } else if (chord === "zoomOut") {
        zoomOut();
      } else if (onFit) {
        onFit();
      } else {
        onZoomChange(1);
      }
    };
  });
  // Whether the steps were folded away when the menu opened, which then
  // offers them itself.
  const stepRef = useRef<HTMLButtonElement>(null);
  const [isFolded, setFolded] = useState(false);
  const stepClassName = cn(
    TOOLBAR_ICON_BUTTON_CLASSNAME,
    "@max-[24rem]/viewer-toolbar:hidden",
  );

  return (
    <div
      className="flex shrink-0 items-center gap-0.5"
      // The zoom chords zoom the document while the keyboard is in its viewer.
      ref={(element) =>
        element
          ? setViewerZoomKeys(element, (chord) => {
              runChord.current?.(chord);
            })
          : undefined
      }
    >
      <ToolbarTooltip label="Zoom Out">
        <button
          className={stepClassName}
          disabled={zoom <= min}
          onClick={zoomOut}
          ref={stepRef}
          type="button"
        >
          <MinusIcon className="size-4" />
        </button>
      </ToolbarTooltip>
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) {
            setFolded(stepRef.current?.checkVisibility() === false);
          }
        }}
      >
        <DropdownMenuTrigger
          aria-label="Zoom"
          className={cn(
            TOOLBAR_FIELD_CLASSNAME,
            "flex min-w-13 items-center justify-center gap-0.5 px-1.5 text-[13px] text-foreground tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:ring-foreground/25 data-[state=open]:[--field-fill:var(--card)]",
          )}
        >
          {Math.round(zoom * 100)}%
          <CaretDownIcon className="hidden size-3 text-muted-foreground @max-[24rem]/viewer-toolbar:block" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-36">
          {isFolded && (
            <>
              <DropdownMenuItem
                disabled={zoom >= max}
                onSelect={(event) => {
                  // Kept open, so the level shows as it steps.
                  event.preventDefault();
                  zoomIn();
                }}
              >
                Zoom In
                <DropdownMenuShortcut>
                  {formatAcceleratorText(
                    WINDOW_MENU_SHORTCUTS.zoomIn.accelerator,
                  )}
                </DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={zoom <= min}
                onSelect={(event) => {
                  event.preventDefault();
                  zoomOut();
                }}
              >
                Zoom Out
                <DropdownMenuShortcut>
                  {formatAcceleratorText(
                    WINDOW_MENU_SHORTCUTS.zoomOut.accelerator,
                  )}
                </DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <ZoomLevelItems
            isFit={isFit}
            max={max}
            min={min}
            onFit={onFit}
            onSelect={onZoomChange}
            zoom={zoom}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      <ToolbarTooltip label="Zoom In">
        <button
          className={stepClassName}
          disabled={zoom >= max}
          onClick={zoomIn}
          type="button"
        >
          <PlusIcon className="size-4" />
        </button>
      </ToolbarTooltip>
    </div>
  );
}

/**
 * A search in the row: a field with ⌘F at its end, last in the row. While it
 * has words, `readout` sits at its end and `children` (the match arrows)
 * follow it. Below the row's first fold it is its icon, and ⌘F or the icon
 * opens the field in that place, over the controls before it, until the
 * keyboard leaves it or Escape.
 *
 * Escape empties it and gives the keyboard back to the file. Where the search
 * has matches to step through (`onStep`), Return steps to the next and
 * Shift-Return the previous, as ⌘G and Shift-⌘G do with the keyboard anywhere
 * in the file, which open the field while there are none (`canStep`).
 */
export function ViewerSearchField({
  canStep = false,
  children,
  label,
  onLeave = leaveField,
  onQueryChange,
  onStep,
  query,
  readout,
}: {
  canStep?: boolean;
  children?: ReactNode;
  label: string;
  /** Gives the keyboard back from the field on Escape, to the file's home where not said. */
  onLeave?: (field: HTMLInputElement) => void;
  onQueryChange: (query: string) => void;
  onStep?: (forward: boolean) => void;
  query: string;
  readout?: string;
}) {
  // Asked for while folded to its icon. The field drawn in the row needs no
  // asking, so this changes nothing there.
  const [isOpen, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const openFind = () => {
    // Drawn before it is focused: folded, it is not there to focus until then.
    flushSync(() => {
      setOpen(true);
    });
    inputRef.current?.focus();
    inputRef.current?.select();
  };
  useFindTarget({
    anchor: inputRef,
    ...(onStep
      ? {
          findAgain: (forward: boolean) => {
            if (canStep) {
              onStep(forward);
            } else {
              openFind();
            }
          },
        }
      : {}),
    holdsKeyboard: () => document.activeElement === inputRef.current,
    openFind,
  });
  const isSearched = query !== "";

  return (
    <>
      <ToolbarTooltip chord="findInPage" label={label}>
        <button
          className={cn(
            TOOLBAR_ICON_BUTTON_CLASSNAME,
            "hidden",
            !isOpen && "@max-[32rem]/viewer-toolbar:grid",
            // Folded with words in it, it says a search is narrowing the file.
            isSearched && "text-primary not-disabled:hover:text-primary",
          )}
          onClick={openFind}
          type="button"
        >
          <MagnifyingGlassIcon className="size-4" />
        </button>
      </ToolbarTooltip>
      <div
        className={cn(
          "flex min-w-0 shrink-0 items-center gap-0.5",
          isOpen
            ? "@max-[32rem]/viewer-toolbar:absolute @max-[32rem]/viewer-toolbar:inset-y-0 @max-[32rem]/viewer-toolbar:right-1.5 @max-[32rem]/viewer-toolbar:z-10 @max-[32rem]/viewer-toolbar:w-[min(18rem,calc(100%-0.75rem))] @max-[32rem]/viewer-toolbar:bg-inherit @max-[32rem]/viewer-toolbar:pl-1.5"
            : "@max-[32rem]/viewer-toolbar:hidden",
        )}
        onBlur={(event) => {
          if (
            !(
              event.relatedTarget instanceof Node &&
              event.currentTarget.contains(event.relatedTarget)
            )
          ) {
            setOpen(false);
          }
        }}
      >
        <label
          className={cn(
            TOOLBAR_FIELD_CLASSNAME,
            "group/field flex w-44 min-w-0 items-center gap-1.5 px-2 text-[13px] text-foreground",
            isOpen &&
              "@max-[32rem]/viewer-toolbar:w-auto @max-[32rem]/viewer-toolbar:flex-1",
          )}
        >
          <MagnifyingGlassIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            aria-label={label}
            className="h-full w-0 min-w-0 flex-1 bg-transparent text-ellipsis outline-none placeholder:text-muted-foreground"
            onChange={(event) => {
              onQueryChange(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) {
                return;
              }
              if (event.key === "Enter" && onStep && canStep) {
                event.preventDefault();
                onStep(!event.shiftKey);
              } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                onQueryChange("");
                setOpen(false);
                onLeave(event.currentTarget);
              }
            }}
            placeholder={label}
            ref={inputRef}
            spellCheck={false}
            type="text"
            value={query}
          />
          {isSearched ? (
            readout && (
              <span
                aria-live="polite"
                className="shrink-0 text-xs text-muted-foreground tabular-nums"
              >
                {readout}
              </span>
            )
          ) : (
            <FieldKeys className="static shrink-0 translate-y-0" />
          )}
        </label>
        {isSearched && children}
      </div>
    </>
  );
}

/**
 * Find in a file, as the row's search field: the match count at the field's
 * end and the arrows after it while it has words.
 */
export function ViewerFindControl({
  activeMatch,
  isReading = false,
  matchCount,
  onLeave,
  onNextMatch,
  onPreviousMatch,
  onQueryChange,
  query,
}: {
  activeMatch: number;
  /** The file is still being read for its matches, so none is no answer yet. */
  isReading?: boolean;
  matchCount: number;
  onLeave?: (field: HTMLInputElement) => void;
  onNextMatch: () => void;
  onPreviousMatch: () => void;
  onQueryChange: (query: string) => void;
  query: string;
}) {
  return (
    <ViewerSearchField
      canStep={matchCount > 0}
      label="Search"
      onLeave={onLeave}
      onQueryChange={onQueryChange}
      onStep={(forward) => {
        if (forward) {
          onNextMatch();
        } else {
          onPreviousMatch();
        }
      }}
      query={query}
      readout={
        isReading
          ? undefined
          : matchCount === 0
            ? "No matches"
            : `${(activeMatch + 1).toLocaleString(displayLocale)} of ${matchCount.toLocaleString(displayLocale)}`
      }
    >
      <ToolbarTooltip chord="findPrevious" label="Previous match">
        <button
          className={TOOLBAR_ICON_BUTTON_CLASSNAME}
          disabled={matchCount === 0}
          onClick={onPreviousMatch}
          type="button"
        >
          <CaretUpIcon className="size-4" />
        </button>
      </ToolbarTooltip>
      <ToolbarTooltip chord="findNext" label="Next match">
        <button
          className={TOOLBAR_ICON_BUTTON_CLASSNAME}
          disabled={matchCount === 0}
          onClick={onNextMatch}
          type="button"
        >
          <CaretDownIcon className="size-4" />
        </button>
      </ToolbarTooltip>
    </ViewerSearchField>
  );
}
