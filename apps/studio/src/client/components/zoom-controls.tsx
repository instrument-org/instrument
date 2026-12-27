import { zoomAtom, takeZoomPickedAsTextSizeAtom } from "@/client/atoms/zoom";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { cn, isMacOS } from "@/client/lib/utils";
import { ZOOM_LEVELS } from "@/client/lib/zoom-levels";
import { stripBand } from "@/shared/constants";
import { WINDOW_MENU_SHORTCUTS } from "@/shared/window-shortcuts";
import { steppedZoom, ZOOM_MAX, ZOOM_MIN } from "@/shared/zoom";
import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react/ArrowCounterClockwise";
import { MinusIcon } from "@phosphor-icons/react/Minus";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { useAtom, useSetAtom } from "jotai";
import { type ReactNode, type Ref, useEffect, useRef, useState } from "react";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

// How long the transient readout stays up after the last zoom change (or after
// the pointer leaves it, so its reset button is reachable while hovered).
const ZOOM_TOAST_MS = 2200;

type ZoomStepperSize = "default" | "menu" | "sm";

/**
 * Shared hover treatment for every segment of {@link ZoomStepperControl},
 * including the readout {@link ZoomLevelMenu} substitutes in. In a menu the
 * segments are flat buttons that highlight as the menu's own rows do.
 */
function zoomStepperSegmentClassName(size: ZoomStepperSize) {
  return cn(
    "focus-visible:-outline-offset-2 disabled:pointer-events-none disabled:opacity-40",
    size === "menu"
      ? "rounded-md hover:bg-foreground/6 dark:hover:bg-foreground/8"
      : "hover:bg-secondary dark:hover:bg-gray-600",
  );
}

/** The readout's own sizing, beside the segment treatment above. */
function zoomReadoutClassName(size: ZoomStepperSize) {
  if (size === "menu") {
    return "h-7 min-w-12 px-1.5 text-sm";
  }
  return cn(
    "px-2 font-medium",
    size === "sm" ? "min-w-10 text-xs" : "min-w-12 text-sm",
  );
}

/**
 * The stepper's readout, opened up into a menu of fixed levels.
 *
 * Every zoom in the app offers the same jump-straight-to-a-level menu, filtered
 * to whatever range that particular zoom allows: stepping a rung at a time is
 * the wrong interaction for going from 100% to 400%. `onFit` is only passed by
 * the document viewers, since nothing else has a width to fit to.
 * `namesResetKey` is only passed for the window's own zoom, the one ⌘0 puts
 * back to 100% wherever the keyboard is.
 */
export function ZoomLevelMenu({
  isFit = false,
  max,
  min,
  namesResetKey = false,
  nested = false,
  onFit,
  onSelect,
  size = "default",
  zoom,
}: {
  isFit?: boolean;
  max: number;
  min: number;
  namesResetKey?: boolean;
  nested?: boolean;
  onFit?: () => void;
  onSelect: (zoom: number) => void;
  /** The size of the {@link ZoomStepperControl} the readout sits in. */
  size?: ZoomStepperSize;
  zoom: number;
}) {
  const levels = (
    <ZoomLevelItems
      isFit={isFit}
      max={max}
      min={min}
      namesResetKey={namesResetKey}
      onFit={onFit}
      onSelect={onSelect}
      zoom={zoom}
    />
  );

  // A menu already inside an open menu has to be a submenu of it rather than a
  // second root. Opening a root moves focus into content portalled outside the
  // menu containing it, which that menu reads as an interaction elsewhere and
  // closes on — taking the level list down with it before anything can be
  // picked. A submenu is a child layer of the same menu, so the parent stays.
  if (nested) {
    return (
      <NestedZoomLevelMenu
        className={cn(
          "justify-center gap-1 rounded-none py-0 tabular-nums [&>svg:last-child]:hidden",
          zoomStepperSegmentClassName(size),
          size !== "menu" &&
            "data-[state=open]:bg-secondary dark:data-[state=open]:bg-gray-600",
          zoomReadoutClassName(size),
        )}
        levels={levels}
        zoom={zoom}
      />
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "flex items-center justify-center tabular-nums",
          zoomStepperSegmentClassName(size),
          "data-[state=open]:bg-secondary dark:data-[state=open]:bg-gray-600",
          zoomReadoutClassName(size),
        )}
      >
        {Math.round(zoom * 100)}%
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-32">
        {levels}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The rows of {@link ZoomLevelMenu}: fit width where there is one, then each
 * fixed level in range, the current one ticked. Exported for a zoom whose
 * readout opens a menu with rows of its own above these.
 */
export function ZoomLevelItems({
  isFit = false,
  max,
  min,
  namesResetKey = false,
  onFit,
  onSelect,
  zoom,
}: {
  isFit?: boolean;
  max: number;
  min: number;
  namesResetKey?: boolean;
  onFit?: () => void;
  onSelect: (zoom: number) => void;
  zoom: number;
}) {
  return (
    <>
      {onFit && (
        <DropdownMenuCheckboxItem checked={isFit} onClick={onFit}>
          Fit Width
        </DropdownMenuCheckboxItem>
      )}
      {ZOOM_LEVELS.filter((level) => level >= min && level <= max).map(
        (level) => (
          <DropdownMenuCheckboxItem
            checked={!isFit && Math.abs(level - zoom) < 0.001}
            key={level}
            onClick={() => {
              onSelect(level);
            }}
          >
            {Math.round(level * 100)}%
            {namesResetKey && level === 1 ? (
              <DropdownMenuShortcut>
                {formatAcceleratorText(
                  WINDOW_MENU_SHORTCUTS.actualSize.accelerator,
                )}
              </DropdownMenuShortcut>
            ) : null}
          </DropdownMenuCheckboxItem>
        ),
      )}
    </>
  );
}

/**
 * The level menu as a submenu of the menu it sits in, opened by a press on
 * the readout the way the standalone one is, rather than by the pointer
 * passing over it: a readout that opens a list on hover reads as a menu row,
 * not as the stepper's middle. The caret a submenu row carries is hidden for
 * the same reason.
 */
function NestedZoomLevelMenu({
  className,
  levels,
  zoom,
}: {
  className: string;
  levels: ReactNode;
  zoom: number;
}) {
  const [isOpen, setOpen] = useState(false);
  return (
    <DropdownMenuSub onOpenChange={setOpen} open={isOpen}>
      <DropdownMenuSubTrigger
        className={className}
        onClick={() => {
          setOpen((open) => !open);
        }}
        // Prevented, Radix skips its own hover handling: the pointer
        // arriving opens nothing and leaving closes nothing.
        onPointerLeave={(event) => {
          event.preventDefault();
        }}
        onPointerMove={(event) => {
          event.preventDefault();
        }}
      >
        {Math.round(zoom * 100)}%
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="min-w-32">
        {levels}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/**
 * Full stepper for the window UI zoom ({@link zoomAtom}), driving the atom
 * directly, for a settings row or, at `size="menu"`, a menu's Zoom row.
 */
export function ZoomStepper({
  className,
  size = "default",
}: {
  /** The stepper's own box, where a page sets its height by the controls beside it. */
  className?: string;
  size?: "default" | "menu";
}) {
  const [zoom, setZoom] = useAtom(zoomAtom);

  return (
    <ZoomStepperControl
      canZoomIn={zoom < ZOOM_MAX}
      canZoomOut={zoom > ZOOM_MIN}
      className={className}
      onZoomIn={() => {
        setZoom((z) =>
          steppedZoom({
            direction: "in",
            factor: z,
            max: ZOOM_MAX,
            min: ZOOM_MIN,
          }),
        );
      }}
      onZoomOut={() => {
        setZoom((z) =>
          steppedZoom({
            direction: "out",
            factor: z,
            max: ZOOM_MAX,
            min: ZOOM_MIN,
          }),
        );
      }}
      readout={
        <ZoomLevelMenu
          max={ZOOM_MAX}
          min={ZOOM_MIN}
          namesResetKey
          nested={size === "menu"}
          onSelect={setZoom}
          size={size}
          zoom={zoom}
        />
      }
      size={size}
    />
  );
}

/**
 * Presentational `-` / `%` / `+` stepper shell. Shared by the window UI
 * zoom ({@link ZoomStepper}), the browser guest's per-page zoom, and the
 * document viewers' per-document zoom, which drive distinct mechanisms (CSS
 * `zoom` on the window, the guest's `setZoomFactor`, each engine's own scale)
 * but render the same control. Callers supply the readout and handlers.
 *
 * `readout` replaces the reset-to-100% button in the middle segment, for
 * callers that hang a menu of zoom levels off it instead. It is rendered as a
 * direct child of the divided row, so it should be a single element carrying
 * {@link zoomStepperSegmentClassName} (a {@link ZoomLevelMenu} given the
 * same `size` does). `size="menu"` draws it flat for a menu row.
 */
export function ZoomStepperControl({
  canZoomIn = true,
  canZoomOut = true,
  className,
  onReset,
  onZoomIn,
  onZoomOut,
  percent,
  readout,
  ref,
  size = "default",
  stepClassName,
}: {
  canZoomIn?: boolean;
  canZoomOut?: boolean;
  className?: string;
  onReset?: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  percent?: number;
  readout?: ReactNode;
  ref?: Ref<HTMLDivElement>;
  size?: ZoomStepperSize;
  /** Styles the two step buttons, which a narrow row may hide where the readout opens every level. */
  stepClassName?: string;
}) {
  const stepWidth = { default: "w-9", menu: "w-7", sm: "w-7" }[size];

  return (
    <div
      className={cn(
        "flex items-stretch",
        size === "menu"
          ? "h-7 gap-0.5"
          : "divide-x divide-border overflow-hidden bg-card button-sheen text-card-foreground shadow-sm dark:bg-gray-700 dark:text-foreground dark:shadow-sm",
        { default: "h-9 rounded-lg", menu: "", sm: "h-7 rounded-md" }[size],
        className,
      )}
      ref={ref}
    >
      <button
        aria-label="Zoom out"
        className={cn(
          "flex items-center justify-center text-muted-foreground hover:text-foreground",
          zoomStepperSegmentClassName(size),
          stepWidth,
          stepClassName,
        )}
        disabled={!canZoomOut}
        onClick={onZoomOut}
        type="button"
      >
        <MinusIcon className="size-4" />
      </button>
      {readout ?? (
        <button
          className={cn(
            "tabular-nums",
            zoomStepperSegmentClassName(size),
            zoomReadoutClassName(size),
          )}
          onClick={onReset}
          title="Reset to 100%"
          type="button"
        >
          {percent}%
        </button>
      )}
      <button
        aria-label="Zoom in"
        className={cn(
          "flex items-center justify-center text-muted-foreground hover:text-foreground",
          zoomStepperSegmentClassName(size),
          stepWidth,
          stepClassName,
        )}
        disabled={!canZoomIn}
        onClick={onZoomIn}
        type="button"
      >
        <PlusIcon className="size-4" />
      </button>
    </div>
  );
}

/**
 * Transient readout of the window UI zoom ({@link zoomAtom}): a pill at the
 * top center, just under the window's bar, that appears on any zoom change (keyboard, wheel/pinch, or the settings
 * stepper) but one picked as a text size ({@link takeZoomPickedAsTextSizeAtom}) and fades out shortly after the last change, so the user gets
 * feedback that something changed without persistent chrome. Includes a reset
 * button; hovering the pill keeps it up so the button stays reachable. Meant to
 * mount once per window.
 *
 * Top center because that is where the eye is while the content grows, and
 * named as the app's because the same chord zooms a page when one holds the
 * keyboard, which says its own level in the address field instead.
 */
export function ZoomToast() {
  const [zoom, setZoom] = useAtom(zoomAtom);
  const takePickedAsTextSize = useSetAtom(takeZoomPickedAsTextSizeAtom);
  const [visible, setVisible] = useState(false);
  // Track the last-seen value so the toast fires only on an actual change, not
  // on mount (including the persisted non-1x value applied before first paint).
  const previousZoom = useRef(zoom);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    if (takePickedAsTextSize(zoom)) {
      previousZoom.current = zoom;
    }
    if (zoom === previousZoom.current) {
      return;
    }
    previousZoom.current = zoom;
    setVisible(true);
    // Re-armed on every change: clearing the prior timer means holding down zoom
    // keeps the pill up and it fades ZOOM_TOAST_MS after the last step.
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      setVisible(false);
    }, ZOOM_TOAST_MS);
  }, [takePickedAsTextSize, zoom]);
  // Apart from the effect above, so a zoom it passes over leaves a pill
  // already up its timer.
  useEffect(
    () => () => {
      clearTimeout(hideTimer.current);
    },
    [],
  );

  return (
    <div
      // oxlint-disable-next-line studio/float-outside-tab -- drawn once per window beside its root (`WindowZoomRoot`), never inside a tab
      className={cn(
        "fixed left-1/2 z-(--layer-menu) flex -translate-x-1/2 items-center gap-1 rounded-full bg-popover py-1 pr-1 pl-3 text-xs font-medium text-popover-foreground shadow-float-md transition-opacity duration-200",
        visible ? "opacity-100" : "pointer-events-none opacity-0",
      )}
      style={{ top: stripBand(isMacOS()) + 8 }}
      onMouseEnter={() => {
        clearTimeout(hideTimer.current);
      }}
      onMouseLeave={() => {
        clearTimeout(hideTimer.current);
        hideTimer.current = setTimeout(() => {
          setVisible(false);
        }, ZOOM_TOAST_MS);
      }}
    >
      <span>
        App zoom <span className="tabular-nums">{Math.round(zoom * 100)}%</span>
      </span>
      <button
        aria-label="Reset zoom to 100%"
        className="flex size-5 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
        onClick={() => {
          setZoom(1);
        }}
        title="Reset to 100%"
        type="button"
      >
        <ArrowCounterClockwiseIcon className="size-3.5" />
      </button>
    </div>
  );
}
