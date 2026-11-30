import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { useFindTarget } from "@/client/hooks/use-find-target";
import {
  type PictureChord,
  setViewerZoomKeys,
} from "@/client/lib/picture-keys";
import { cn } from "@/client/lib/utils";
import { MAX_ZOOM, MIN_ZOOM } from "@/client/lib/zoom-levels";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { steppedZoom } from "@/shared/zoom";
import { CaretLeftIcon } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { MagnifyingGlassIcon } from "@phosphor-icons/react/MagnifyingGlass";
import {
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { FindRow } from "../find-row";
import { ThumbnailsIcon } from "../icons/thumbnails-icon";
import { ViewerToolbarIntoContext } from "./viewer-toolbar-into";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { toolbarClassName } from "../ui/toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { ZoomLevelMenu, ZoomStepperControl } from "../zoom-controls";

const actionClassName = toolbarClassName({
  className: "size-7",
  pressed: false,
});

const openableClassName =
  "data-[state=open]:bg-accent data-[state=open]:text-accent-foreground";

/**
 * Find lives behind a popover in every viewer rather than in the toolbar
 * itself, so the toolbar stays the same width at every panel size and the
 * narrow artifact panel does not have to drop it. The popover is the card the
 * browser's find opens over a page, at the same width, around the same
 * {@link FindRow}.
 */
export function ViewerFindControl({
  activeMatch,
  matchCount,
  onNextMatch,
  onPreviousMatch,
  onQueryChange,
  query,
}: {
  activeMatch: number;
  matchCount: number;
  onNextMatch: () => void;
  onPreviousMatch: () => void;
  onQueryChange: (query: string) => void;
  query: string;
}) {
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // The popover is portalled out of the viewer, so a press with the caret
  // already in its field is the viewer's too.
  useFindTarget({
    anchor: triggerRef,
    holdsKeyboard: () => document.activeElement === inputRef.current,
    openFind: () => {
      setOpen(true);
      inputRef.current?.focus();
      inputRef.current?.select();
    },
  });

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [open]);

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              aria-label="Find in document"
              ref={triggerRef}
              className={toolbarClassName({
                className: cn("size-7", openableClassName),
                pressed: false,
              })}
              size="icon-sm"
              variant="ghost"
            >
              <MagnifyingGlassIcon className="size-4" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent className="flex items-center gap-2">
          Find in document
          <ShortcutKeys accelerator={WINDOW_SHORTCUTS.findInPage.accelerator} />
        </TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-90 p-1.5">
        <FindRow
          activeMatch={activeMatch + 1}
          inputRef={inputRef}
          matchCount={matchCount}
          onClose={() => {
            onQueryChange("");
            setOpen(false);
          }}
          onNextMatch={onNextMatch}
          onPreviousMatch={onPreviousMatch}
          onQueryChange={onQueryChange}
          placeholder="Find in document"
          query={query}
        />
      </PopoverContent>
    </Popover>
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
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            aria-label={`Previous ${label}`}
            className={cn(
              actionClassName,
              "@max-[360px]/viewer-toolbar:hidden",
            )}
            disabled={page <= 1}
            onClick={() => {
              onPageChange(page - 1);
            }}
            size="icon-sm"
            variant="ghost"
          >
            <CaretLeftIcon className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Previous {label}</TooltipContent>
      </Tooltip>
      <Input
        aria-label={`Current ${label}`}
        className="h-7 w-11 px-1 text-center text-xs tabular-nums"
        inputMode="numeric"
        onBlur={(event) => {
          commit(event.target.value);
        }}
        onChange={(event) => {
          setDraft(event.target.value);
        }}
        onKeyDown={(event) => {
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
      <span className="px-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
        / {count}
      </span>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            aria-label={`Next ${label}`}
            className={cn(
              actionClassName,
              "@max-[360px]/viewer-toolbar:hidden",
            )}
            disabled={page >= count}
            onClick={() => {
              onPageChange(page + 1);
            }}
            size="icon-sm"
            variant="ghost"
          >
            <CaretRightIcon className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Next {label}</TooltipContent>
      </Tooltip>
    </div>
  );
}

export function ViewerRailToggle({
  onToggle,
  open,
}: {
  onToggle: () => void;
  open: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label={open ? "Hide thumbnails" : "Show thumbnails"}
          className={toolbarClassName({ className: "size-7", pressed: open })}
          onClick={onToggle}
          size="icon-sm"
          variant="ghost"
        >
          <ThumbnailsIcon className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {open ? "Hide thumbnails" : "Show thumbnails"}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The row of document controls beneath the file viewer's own header. Same
 * height as that header (`h-10` in both) and no rule between them, so the two
 * read as one band of chrome. Being the last row of that band, this is the one
 * that carries the hairline closing it; the header defers to it for every
 * format the viewer registry marks as having a toolbar.
 *
 * Groups are spaced apart rather than ruled apart: the zoom stepper is a single
 * bounded control and the rest are ghost buttons, so gaps alone carry the
 * grouping without stacking a second set of vertical lines onto it.
 *
 * Under the header its controls sit high, tucked against it; in a viewer with
 * no header of its own (its actions in a tab's row above) it is a row by
 * itself, and they are centered in it.
 *
 * Declares a container so the controls inside can collapse against the panel's
 * own width. The artifact panel is resizable and the window is zoomable, so a
 * viewport breakpoint would be measuring the wrong thing.
 *
 * Under a file viewer that has a row to draw into
 * (`ViewerToolbarIntoContext`), the controls go there and this is no row at
 * all; a mark stays in the viewer, so the search in the controls is still the
 * viewer's.
 */
export function ViewerToolbar({ children }: { children: ReactNode }) {
  const into = useContext(ViewerToolbarIntoContext);
  const markId = useId();
  if (into !== undefined) {
    return (
      <>
        <span hidden id={markId} />
        {into &&
          createPortal(
            <div
              className="@container/viewer-toolbar flex min-w-0 flex-1 items-center gap-3 px-1.5 select-none"
              data-find-surface-of={markId}
            >
              {children}
            </div>,
            into,
          )}
      </>
    );
  }
  return (
    <div className="@container/viewer-toolbar flex h-10 shrink-0 items-center gap-3 px-2 pb-3 viewer-chrome-stroke select-none in-data-headless:pb-0">
      {children}
    </div>
  );
}

export function ViewerToolbarSpacer() {
  return <div className="flex-1" />;
}

/**
 * The app's zoom stepper, with its readout opened up into a menu of fixed
 * levels. `onFit` is optional because not every format has a meaningful
 * fit-to-width (a spreadsheet does not).
 *
 * `min`/`max` default to the range the level menu offers; a format whose engine
 * clamps to its own range passes that instead, so the stepper stops where the
 * document actually stops.
 *
 * `isFit` marks fit-width as the current selection. Fit is a mode that survives
 * container resizes, not a one-off jump to a level, so the menu has to show
 * which of the two the document is on; the readout stays a percentage because
 * that is still what the stepper would move from.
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
  return (
    <ZoomStepperControl
      canZoomIn={zoom < max}
      canZoomOut={zoom > min}
      // Leading the row, the stepper's own box edge is what has to land on the
      // filename's column, not a glyph inset like the ghost buttons have.
      className="first:ml-1.5"
      onZoomIn={zoomIn}
      onZoomOut={zoomOut}
      // The zoom chords zoom the document while the keyboard is in its viewer.
      ref={(element) =>
        element
          ? setViewerZoomKeys(element, (chord) => {
              runChord.current?.(chord);
            })
          : undefined
      }
      readout={
        <ZoomLevelMenu
          compact
          isFit={isFit}
          max={max}
          min={min}
          onFit={onFit}
          onSelect={onZoomChange}
          zoom={zoom}
        />
      }
      size="sm"
      stepClassName="@max-[330px]/viewer-toolbar:hidden"
    />
  );
}
