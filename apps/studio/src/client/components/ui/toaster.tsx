import { CheckCircleIcon } from "@phosphor-icons/react/CheckCircle";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";
import { XIcon } from "@phosphor-icons/react/X";
import * as ToastPrimitive from "@radix-ui/react-toast";
import {
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { MiddleTruncate } from "@/client/components/middle-truncate";
import { setToastDeveloperMode } from "@/client/lib/toast";
import {
  isToastButton,
  type Toast,
  type ToastButton,
  type ToastKind,
  type ToastLine,
  type ToastText,
  TOAST_EXIT_MS,
  toastList,
} from "@/client/lib/toast-list";
import { UNDO_LABEL } from "@/client/lib/undo-toast";
import { cn, isMacOS } from "@/client/lib/utils";
import { windowCardTop } from "@/shared/constants";

import { buttonVariants } from "./button";
import { Spinner } from "./spinner";
import { ToastChange } from "./toast-change";

// A toast card's width in layout px; the window narrows it
// when what it stands in is narrower (`window/window-frame.tsx`).
export const TOAST_WIDTH = 380;

/** How far in from the window's right edge toasts stand, and the least room they leave at its left. */
export const TOAST_WINDOW_INSET = 16;
/** How far below the top of the window's card the top toast stands. */
const TOAST_CARD_INSET = 8;

/** The most toasts up at once. */
const MAX_TOASTS = 3;
/** How much smaller each toast stands than the one above it. */
const TOAST_SHRINK = 0.05;
/** The space between two toasts in the stack, in layout px. */
const TOAST_GAP = 8;

/** How long a toast stays when nothing says otherwise. */
const DEFAULT_DURATION_MS = 4000;

/** How far a swipe, in layout px, takes a toast away when it lets go. */
const SWIPE_DISTANCE = 45;
/** How fast a swipe, in layout px per ms, takes a toast away however short. */
const SWIPE_SPEED = 0.11;
/** How far the pointer moves before a swipe picks its axis, so a wobble at the start of a throw doesn't pick the wrong one. */
const SWIPE_AXIS_LOCK = 6;

/** A kind's mark, at the size a one-row toast draws it unless said. */
function KindMark({
  className = "size-4.5",
  kind,
}: {
  className?: string;
  kind: Exclude<ToastKind, "default">;
}) {
  switch (kind) {
    case "error": {
      return (
        <RingedMark className={cn("text-(--toast-error)", className)}>
          <WarningCircleIcon className="size-full" weight="fill" />
        </RingedMark>
      );
    }
    case "info": {
      return (
        <InfoIcon
          className={cn("text-(--toast-muted)", className)}
          weight="fill"
        />
      );
    }
    case "loading": {
      return <Spinner delay={0} />;
    }
    case "success": {
      return (
        <RingedMark className={cn("text-(--toast-success)", className)}>
          <CheckCircleIcon className="size-full" weight="fill" />
        </RingedMark>
      );
    }
    case "warning": {
      return (
        <WarningIcon
          className={cn("text-(--toast-muted)", className)}
          weight="fill"
        />
      );
    }
  }
}

/** A round mark over the ring that closes into it as its work ends (`ToastChange`), out of sight the rest of the time. */
function RingedMark({
  children,
  className,
}: {
  children: ReactNode;
  className: string;
}) {
  return (
    <span className={cn("relative block", className)}>
      <svg
        aria-hidden
        className="absolute inset-0 size-full opacity-0"
        data-ring=""
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="24"
        viewBox="0 0 256 256"
      >
        <circle cx="128" cy="128" pathLength="100" r="92" />
      </svg>
      {children}
    </span>
  );
}

// A toast is one of two shapes. A title alone, or with a word or two beside
// it (`isRow`), is one row as wide as its words. Everything else is a card: at
// its left a picture of what it is about or its kind's mark, in one 36px slot
// so words line up down a stack; its title over its line and its sentence; and
// its buttons at the right, on the row with the words. Buttons stand under the
// words where a sentence needs the width, except Undo, which is short and
// always in the same place. A card is as wide as its words where nothing
// stands at its right.
//
// The card is a box around its face, which has the words and takes the size
// they need. Shown again under its id, the card eases to its face's new size
// while the face stands at it already (`ToastChange`), from the right edge.

const PARTS = {
  action:
    "bg-(--toast-fill) text-(--toast-fg) hover:bg-(--toast-fill-hover) hover:text-(--toast-fg)",
  cancel:
    "text-(--toast-muted) hover:bg-(--toast-fill) hover:text-(--toast-fg)",
  close:
    "order-last grid size-6 shrink-0 place-items-center rounded-md text-(--toast-muted) hover:bg-(--toast-fill) hover:text-(--toast-fg)",
  description: "leading-4.5 text-(--toast-muted) select-text",
  line: "flex min-w-0 items-center text-(--toast-muted) select-text",
  title: "font-medium text-(--toast-fg) select-text",
};

function subscribeToVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => {
    document.removeEventListener("visibilitychange", onChange);
  };
}

/**
 * Draws the toasts in `client/lib/toast-list.ts` in Radix's toast viewport,
 * which moves the keyboard to them on F8 and keeps a click on one from closing
 * an open dialog or menu; each is announced to a screen reader as it comes up.
 *
 * It stands its toasts in the top right corner of the window's card, as far in
 * from its top as from its right, over the tab row and under the system's
 * caption buttons off the Mac. They are a stack of up to `MAX_TOASTS`: the
 * newest on top and each older one below it, a little smaller the further
 * down it is. Each runs out on its own clock; a newer one past the limit
 * takes away the oldest that isn't waiting on its work (a loading toast) or
 * on the person (one that stays until closed). Their surface is the theme's inverse, smoked dark glass in light
 * mode and frosted light in dark mode, so a toast reads apart from whatever
 * page or chat it covers (`.toast-hud` in `styles/globals.css`).
 *
 * It holds its toasts' clocks while the pointer is over one or
 * pressing on one, while the keyboard is on one, and while the window is
 * hidden. How long each one stays is decided in `client/lib/toast.tsx`.
 */
export function Toaster({ style }: { style?: CSSProperties }) {
  const isDeveloperMode = useDeveloperMode();
  useEffect(() => {
    setToastDeveloperMode(isDeveloperMode);
  }, [isDeveloperMode]);

  // Newest first.
  const toasts = useSyncExternalStore(toastList.subscribe, toastList.getToasts);
  const staying = toasts.filter((shown) => shown.leaving === undefined);
  useEffect(() => {
    const over = staying.length - MAX_TOASTS;
    if (over <= 0) {
      return;
    }
    const waiting = (shown: Toast) =>
      shown.kind === "loading" || shown.duration === Infinity;
    const oldestFirst = staying.toReversed();
    const goers = [
      ...oldestFirst.filter((shown) => !waiting(shown)),
      ...oldestFirst.filter(waiting),
    ].slice(0, over);
    for (const goer of goers) {
      toastList.dismiss(goer.id);
    }
  }, [staying]);

  const [isHovered, setIsHovered] = useState(false);
  const [isPressed, setIsPressed] = useState(false);
  const [hasKeyboard, setHasKeyboard] = useState(false);
  const isHidden = useSyncExternalStore(
    subscribeToVisibility,
    () => document.hidden,
  );
  // A toast taken away from under a still pointer leaves nothing to hear it
  // go, so the next one would come up held.
  if (staying.length === 0 && (isHovered || hasKeyboard)) {
    setIsHovered(false);
    setHasKeyboard(false);
  }
  const isPaused = isHovered || isPressed || hasKeyboard || isHidden;

  // A press ends wherever it is let go, and a release the page never sees
  // (a window drag region, an OS gesture) ends at the next move with no
  // button held, so the clocks never stay held.
  useEffect(() => {
    if (!isPressed) {
      return;
    }
    const release = () => {
      setIsPressed(false);
    };
    const move = (event: globalThis.PointerEvent) => {
      if (event.buttons === 0) {
        release();
      }
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("pointermove", move);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("blur", release);
    };
  }, [isPressed]);

  // The list is Radix's, followed through the DOM.
  const followList = (list: HTMLOListElement | null) => {
    if (!list) {
      return;
    }
    const enter = () => {
      setIsHovered(true);
    };
    const leave = () => {
      setIsHovered(false);
    };
    const press = () => {
      setIsPressed(true);
    };
    // Held only for a keyboard, which F8 or Tab brought here: a click on a
    // toast's button gives it the focus too, and the focus stays in the list
    // once that toast has gone.
    const focus = (event: FocusEvent) => {
      setHasKeyboard(
        event.target instanceof Element &&
          event.target.matches(":focus-visible"),
      );
    };
    const blur = (event: FocusEvent) => {
      if (
        !(
          event.relatedTarget instanceof Node &&
          list.contains(event.relatedTarget)
        )
      ) {
        setHasKeyboard(false);
      }
    };
    list.addEventListener("pointerenter", enter);
    list.addEventListener("pointerleave", leave);
    list.addEventListener("pointerdown", press);
    list.addEventListener("focusin", focus);
    list.addEventListener("focusout", blur);
    return () => {
      list.removeEventListener("pointerenter", enter);
      list.removeEventListener("pointerleave", leave);
      list.removeEventListener("pointerdown", press);
      list.removeEventListener("focusin", focus);
      list.removeEventListener("focusout", blur);
    };
  };

  // Each toast by its height in layout px, which stands the older ones
  // below it.
  const [heights, setHeights] = useState<ReadonlyMap<number, number>>(
    new Map(),
  );
  const measure = (key: number, height: number) => {
    setHeights((known) =>
      known.get(key) === height ? known : new Map(known).set(key, height),
    );
  };
  const offsets: number[] = [];
  let below = 0;
  for (const [index, shown] of staying.entries()) {
    offsets.push(below);
    below +=
      (heights.get(shown.key) ?? 0) * (1 - index * TOAST_SHRINK) + TOAST_GAP;
  }

  // React's style type has no custom properties.
  const customProperties = {
    "--toast-exit": `${String(TOAST_EXIT_MS)}ms`,
    "--width": `${TOAST_WIDTH}px`,
  } as CSSProperties;

  return (
    <ToastPrimitive.Provider>
      <ToastPrimitive.Viewport
        className="pointer-events-none fixed z-999999999 w-(--width) outline-none"
        data-toaster=""
        ref={followList}
        style={{
          ...customProperties,
          ...style,
          right: TOAST_WINDOW_INSET,
          top: windowCardTop(isMacOS()) + TOAST_CARD_INSET,
        }}
      >
        {toasts.map((toast) => {
          const index = staying.indexOf(toast);
          return (
            <ToastItem
              index={index}
              isPaused={isPaused}
              key={toast.key}
              measure={measure}
              offset={offsets[index] ?? 0}
              stackSize={toasts.length}
              toast={toast}
            />
          );
        })}
      </ToastPrimitive.Viewport>
      <ToastAnnouncer toasts={staying} />
    </ToastPrimitive.Provider>
  );
}

function textOf(text: ToastText) {
  return typeof text === "function" ? text() : text;
}

/** Runs a toast's clock while it is up, held while `isPaused`; shown again under its id, it starts again. */
function useAutoClose(toast: Toast, isPaused: boolean) {
  const duration = toast.duration ?? DEFAULT_DURATION_MS;
  const clock = useRef({ remaining: duration, showings: toast.showings });
  const runs =
    toast.leaving === undefined &&
    toast.kind !== "loading" &&
    Number.isFinite(duration);
  useEffect(() => {
    if (clock.current.showings !== toast.showings) {
      clock.current = { remaining: duration, showings: toast.showings };
    }
    if (!runs || isPaused) {
      return;
    }
    const startedAt = Date.now();
    const timer = window.setTimeout(
      () => {
        toastList.runOut(toast.id);
      },
      Math.max(clock.current.remaining, 0),
    );
    return () => {
      window.clearTimeout(timer);
      clock.current.remaining -= Date.now() - startedAt;
    };
  }, [duration, isPaused, runs, toast.id, toast.showings]);
}

/**
 * Lets a toast be swiped right and away, off the window's edge.
 * A swipe whose release the page never sees ends at a cancel, a lost capture,
 * or the next move with no button held.
 */
function useSwipe(toast: Toast) {
  const drag = useRef<{
    element: HTMLLIElement;
    isSwiping?: boolean;
    startedAt: number;
    stopFollowing: () => void;
    x: number;
    y: number;
  }>(undefined);
  useEffect(() => () => drag.current?.stopFollowing(), []);

  const finish = () => {
    const swipe = drag.current;
    if (!swipe) {
      return;
    }
    drag.current = undefined;
    swipe.stopFollowing();
    const { element } = swipe;
    element.removeAttribute("data-swiping");
    if (!swipe.isSwiping) {
      return;
    }
    const distance = Number.parseFloat(
      element.style.getPropertyValue("--swipe-x") || "0",
    );
    const speed = distance / Math.max(Date.now() - swipe.startedAt, 1);
    if (distance > 0 && (distance >= SWIPE_DISTANCE || speed > SWIPE_SPEED)) {
      toastList.swipeAway(toast.id);
      return;
    }
    element.style.removeProperty("--swipe-x");
  };

  return {
    onLostPointerCapture: finish,
    onPointerCancel: finish,
    onPointerDown: (event: PointerEvent<HTMLLIElement>) => {
      if (
        event.button !== 0 ||
        toast.leaving !== undefined ||
        (event.target instanceof Element && event.target.closest("button"))
      ) {
        return;
      }
      drag.current?.stopFollowing();
      // A release the page never sees would otherwise leave the toast
      // following the pointer about.
      const moveWithoutButton = (move: globalThis.PointerEvent) => {
        if (move.buttons === 0) {
          finish();
        }
      };
      window.addEventListener("pointermove", moveWithoutButton);
      window.addEventListener("pointercancel", finish);
      drag.current = {
        element: event.currentTarget,
        startedAt: Date.now(),
        stopFollowing: () => {
          window.removeEventListener("pointermove", moveWithoutButton);
          window.removeEventListener("pointercancel", finish);
        },
        x: event.clientX,
        y: event.clientY,
      };
    },
    onPointerMove: (event: PointerEvent<HTMLLIElement>) => {
      const swipe = drag.current;
      if (!swipe) {
        return;
      }
      if (event.buttons === 0) {
        finish();
        return;
      }
      if ((window.getSelection()?.toString().length ?? 0) > 0) {
        return;
      }
      const x = event.clientX - swipe.x;
      const y = event.clientY - swipe.y;
      if (!swipe.isSwiping) {
        if (Math.max(Math.abs(x), Math.abs(y)) <= SWIPE_AXIS_LOCK) {
          return;
        }
        // A drag up or down is no swipe.
        if (Math.abs(y) > Math.abs(x)) {
          finish();
          return;
        }
        swipe.isSwiping = true;
        swipe.element.setPointerCapture(event.pointerId);
        swipe.element.setAttribute("data-swiping", "");
      }
      swipe.element.style.setProperty("--swipe-x", `${Math.max(x, 0)}px`);
    },
    onPointerUp: finish,
  };
}

function ToastItem({
  index,
  isPaused,
  measure,
  offset,
  stackSize,
  toast,
}: {
  /** Its place among the toasts staying, newest first; -1 once on its way out. */
  index: number;
  isPaused: boolean;
  measure: (key: number, height: number) => void;
  /** How far below the stack's top it stands, in layout px. */
  offset: number;
  stackSize: number;
  toast: Toast;
}) {
  useAutoClose(toast, isPaused);
  const swipe = useSwipe(toast);
  const isStaying = index >= 0;
  const element = useRef<HTMLLIElement>(null);
  const face = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = face.current;
    if (node) {
      measure(toast.key, node.offsetHeight);
    }
  });
  // One on its way out leaves from where it stood.
  const [place, setPlace] = useState({ index, offset });
  if (isStaying && (place.index !== index || place.offset !== offset)) {
    setPlace({ index, offset });
  }

  const { action, cancel, description, lead, line, progress } = toast;
  const hasButtons = Boolean(action) || Boolean(cancel);
  const hasMark = toast.icon !== undefined || toast.kind !== "default";
  const isRow =
    toast.isRow ??
    (!lead &&
      line === undefined &&
      description === undefined &&
      progress === undefined &&
      !(hasButtons && hasMark));
  const isUndo = isToastButton(action) && action.label === UNDO_LABEL;
  const areButtonsUnder =
    !isRow && hasButtons && description !== undefined && !isUndo;
  const isFullWidth =
    !isRow &&
    (areButtonsUnder ||
      progress !== undefined ||
      (hasButtons && (line !== undefined || description !== undefined)));
  const mark =
    toast.icon ??
    (toast.kind === "default" ? undefined : (
      <KindMark className={isRow ? undefined : "size-5.5"} kind={toast.kind} />
    ));
  // A toast going with the focus in it hands the focus to its list, which
  // would otherwise drop it to the page once the toast is inert.
  const keepFocus = () => {
    const node = element.current;
    if (node?.contains(document.activeElement)) {
      node.parentElement?.focus();
    }
  };
  const pressButton = (
    button: ToastButton,
    event: MouseEvent<HTMLButtonElement>,
    { mayStay }: { mayStay: boolean },
  ) => {
    button.onClick(event);
    if (!mayStay || !event.defaultPrevented) {
      keepFocus();
      // Without its `onDismiss`, as a toast goes after its action.
      toastList.remove(toast.id);
    }
  };

  const buttons = hasButtons && (
    <>
      {isToastButton(action) ? (
        <ToastActionButton
          button={action}
          className={PARTS.action}
          data-action=""
          isRow={isRow}
          onPress={(event) => {
            pressButton(action, event, { mayStay: true });
          }}
        />
      ) : (
        action
      )}
      {isToastButton(cancel) ? (
        <ToastActionButton
          button={cancel}
          className={PARTS.cancel}
          data-cancel=""
          isRow={isRow}
          onPress={(event) => {
            pressButton(cancel, event, { mayStay: false });
          }}
        />
      ) : (
        cancel
      )}
    </>
  );
  const lineText = line !== undefined && (
    <ToastLineText isRow={isRow} line={line} />
  );

  return (
    // Not Radix's `Toast.Root`, which is a dismissable layer: Escape would
    // close the newest toast, and while one was up an open dialog would never
    // hear Escape at all. Escape belongs to whatever has the focus.
    <li
      aria-atomic
      aria-live="off"
      className={cn(
        "toast-hud flex items-start justify-end text-[13px]",
        isFullWidth ? "w-(--width)" : "w-fit max-w-(--width)",
        toast.classNames?.toast,
      )}
      data-front={index === 0}
      data-kind={toast.kind}
      data-removed={toast.leaving !== undefined}
      data-swipe-out={toast.leaving === "swiped"}
      data-toast=""
      data-toast-key={toast.key}
      inert={!isStaying}
      ref={element}
      role="status"
      style={
        {
          // A modal dialog sets `body { pointer-events: none }`; a toast on
          // screen takes the pointer all the same, so a click on it never
          // falls through to the dialog's overlay.
          "--offset": `${place.offset}px`,
          "--scale": 1 - place.index * TOAST_SHRINK,
          pointerEvents: isStaying ? "auto" : "none",
          zIndex: stackSize - place.index,
        } as CSSProperties
      }
      tabIndex={0}
      {...swipe}
    >
      <div
        className={cn(
          "flex max-w-[inherit] shrink-0",
          isFullWidth ? "w-(--width)" : "w-max",
          isRow
            ? cn(
                "items-center gap-2.5 py-2 pl-3",
                mark === undefined && "pl-4",
                toast.kind === "loading" ? "pr-4" : "pr-2",
              )
            : cn(
                "gap-3 p-2.5",
                areButtonsUnder ? "items-start py-3" : "items-center",
                !lead && mark === undefined && "pl-4",
                toast.kind === "loading" && !hasButtons && "pr-3.5",
              ),
        )}
        data-face=""
        ref={face}
      >
        {toast.kind !== "loading" && (
          <button
            aria-label="Close toast"
            className={cn(
              PARTS.close,
              !isRow && (areButtonsUnder ? "-mt-0.5" : "-ml-1"),
            )}
            data-close-button=""
            onClick={() => {
              keepFocus();
              toastList.dismiss(toast.id);
            }}
            type="button"
          >
            <XIcon className="size-3" />
          </button>
        )}
        {!isRow && lead ? (
          <div className="shrink-0" data-icon="">
            {lead}
          </div>
        ) : (
          mark !== undefined && (
            <div
              className={cn(
                "grid shrink-0 place-items-center",
                !isRow && "min-h-4.5 w-9",
                areButtonsUnder && "-mt-0.5",
              )}
              data-icon=""
            >
              {mark}
            </div>
          )
        )}
        <div
          className={cn(
            "min-w-0 flex-1",
            isRow && "flex items-center gap-1.5",
            !isRow && !isFullWidth && "pr-1",
          )}
          data-content=""
        >
          <div
            className={cn(
              PARTS.title,
              isRow ? "leading-5" : "leading-4.5",
              isRow && line !== undefined && "shrink-0",
            )}
            data-title=""
          >
            {textOf(toast.title)}
          </div>
          {lineText}
          {description !== undefined && (
            <div
              className={cn(
                PARTS.description,
                line === undefined ? "mt-px" : "mt-1",
              )}
              data-description=""
            >
              {textOf(description)}
            </div>
          )}
          {progress !== undefined && <ProgressBar percent={progress} />}
          {areButtonsUnder && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">{buttons}</div>
          )}
        </div>
        {!areButtonsUnder && buttons}
      </div>
      <ToastChange card={element} toast={toast} />
    </li>
  );
}

/** The line under a title, or beside it on one row: its name cut in the middle, what follows the name whole. */
function ToastLineText({ isRow, line }: { isRow: boolean; line: ToastLine }) {
  const { after, icon, isFile, text }: Exclude<ToastLine, string> =
    typeof line === "string" ? { text: line } : line;
  return (
    <div
      className={cn(PARTS.line, isRow ? "leading-5" : "mt-px leading-4.5")}
      data-line=""
    >
      {icon !== undefined && (
        <span className="mr-1.5 grid shrink-0 place-items-center">{icon}</span>
      )}
      <MiddleTruncate extension={isFile} text={text} />
      {after !== undefined && (
        <span className="shrink-0 whitespace-pre"> {after}</span>
      )}
    </div>
  );
}

/** How far along a toast's work is. */
function ProgressBar({ percent }: { percent: number }) {
  return (
    <div
      aria-label="Progress"
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={Math.round(percent)}
      className="mt-2 mb-0.5 h-1 overflow-hidden rounded-full bg-(--toast-fill-hover)"
      role="progressbar"
    >
      <div
        className="h-full rounded-full bg-(--toast-fg) opacity-85 transition-[width] duration-300 motion-reduce:transition-none"
        style={{ width: `${Math.min(Math.max(percent, 0), 100)}%` }}
      />
    </div>
  );
}

/** A toast's action or cancel. */
function ToastActionButton({
  button,
  className,
  isRow,
  onPress,
  ...data
}: {
  button: ToastButton;
  className: string;
  "data-action"?: string;
  "data-cancel"?: string;
  isRow: boolean;
  onPress: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      {...data}
      className={buttonVariants({
        className: cn(className, !isRow && "h-7"),
        size: "xs",
        variant: "ghost",
      })}
      data-button=""
      onClick={onPress}
      type="button"
    >
      {button.label}
    </button>
  );
}

/** How long an announced toast's words stay in the live region, as Radix's. */
const ANNOUNCE_MS = 1000;

/**
 * Says each toast as it comes up, and again when it is shown again, through
 * one live region that is always there: words put into a region as it mounts
 * are often not read. One showing how far along its work is, is said again
 * only when its title changes, not at each step.
 */
function ToastAnnouncer({ toasts }: { toasts: readonly Toast[] }) {
  const [words, setWords] = useState("");
  const newest = toasts[0];
  const key = newest?.key;
  const showing =
    newest?.progress !== undefined && typeof newest.title === "string"
      ? newest.title
      : newest?.showings;
  useEffect(() => {
    if (key === undefined) {
      return;
    }
    const card = document.querySelector(`[data-toast-key="${key}"]`);
    // oxlint-disable-next-line react/set-state-in-effect -- reads the toast's words from its card, which is in the DOM only once committed
    setWords(card ? `Notification ${spokenText(card)}` : "");
    const clear = setTimeout(() => {
      setWords("");
    }, ANNOUNCE_MS);
    return () => {
      clearTimeout(clear);
    };
  }, [key, showing]);
  return (
    <div aria-atomic aria-live="assertive" className="sr-only" role="status">
      {words}
    </div>
  );
}

/** A toast's words as a screen reader says them, leaving out what it hides. */
function spokenText(node: Node): string {
  if (node instanceof Text) {
    return node.data;
  }
  if (node instanceof Element && node.getAttribute("aria-hidden") === "true") {
    return "";
  }
  return Array.from(node.childNodes, spokenText)
    .filter((part) => part.trim() !== "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}
