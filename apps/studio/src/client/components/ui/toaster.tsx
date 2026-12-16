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
import { cssZoomOf } from "@/client/lib/middle-truncate";
import { setToastDeveloperMode } from "@/client/lib/toast";
import {
  isToastButton,
  type Toast,
  type ToastButton,
  type ToastKind,
  type ToastText,
  toastList,
} from "@/client/lib/toast-list";
import { cn } from "@/client/lib/utils";

import { buttonVariants } from "./button";
import { Spinner } from "./spinner";

// Notices toast from a second Toaster in the card's corner
// (`window/window-frame.tsx`); Help lists them.
export const NOTICE_TOASTER = "notices";

// A toast card's width, and the stack's, in layout px; the window narrows it
// when what it stands in is narrower (`window/window-frame.tsx`).
export const TOAST_WIDTH = 380;

/** How long a toast stays when nothing says otherwise. */
const DEFAULT_DURATION_MS = 4000;

/** How far a swipe, in layout px, takes a toast away when it lets go. */
const SWIPE_DISTANCE = 45;
/** How fast a swipe, in layout px per ms, takes a toast away however short. */
const SWIPE_SPEED = 0.11;
/** How far the pointer moves before a swipe picks its axis, so a wobble at the start of a throw doesn't pick the wrong one. */
const SWIPE_AXIS_LOCK = 6;

/** The space between the cards of a stack opened by the pointer, and how much of each card behind the front one peeks out above it while it is shut. */
const STACK_GAP = 8;

type SwipeDirection = "down" | "left";

const ICONS: Record<Exclude<ToastKind, "default">, ReactNode> = {
  error: (
    <WarningCircleIcon className="size-5 text-(--toast-error)" weight="fill" />
  ),
  info: <InfoIcon className="size-5 text-(--toast-muted)" weight="fill" />,
  loading: <Spinner delay={0} />,
  success: (
    <CheckCircleIcon className="size-5 text-(--toast-success)" weight="fill" />
  ),
  warning: (
    <WarningIcon className="size-5 text-(--toast-muted)" weight="fill" />
  ),
};

// A toast with only a title is a row as wide as its words; one with a
// description or a button is a card at the stack's full width, the close in
// its top right corner and its buttons on a row under the words, starting
// where the words start, so a long title wraps beside nothing. A card lays out
// on a grid (icon, words, close; then action and cancel under the words),
// placed by the classes that start `in-[…]`.

const HUD_TOAST =
  "toast-hud flex w-fit max-w-(--width) items-center gap-3 py-2 pr-2 pl-4 text-[13px] has-[[data-description],[data-button]]:grid has-[[data-description],[data-button]]:w-(--width) has-[[data-description],[data-button]]:grid-cols-[auto_auto_auto_minmax(0,1fr)_auto] has-[[data-description],[data-button]]:items-start has-[[data-description],[data-button]]:gap-0 has-[[data-description],[data-button]]:py-3.5 has-[[data-description],[data-button]]:pr-3 has-[[data-description],[data-button]]:pl-4";

const PARTS = {
  // The action is a Button at its xs size on a tint of the toast's own color
  // and the cancel a ghost one after it.
  action: buttonVariants({
    className:
      "bg-(--toast-fill) text-(--toast-fg) hover:bg-(--toast-fill-hover) hover:text-(--toast-fg) in-[[data-toast]:has([data-description],[data-button])]:col-start-2 in-[[data-toast]:has([data-description],[data-button])]:row-start-2 in-[[data-toast]:has([data-description],[data-button])]:mt-2.5 in-[[data-toast]:has([data-description],[data-button])]:mr-1.5",
    size: "xs",
    variant: "ghost",
  }),
  cancel: buttonVariants({
    className:
      "text-(--toast-muted) hover:bg-(--toast-fill) hover:text-(--toast-fg) in-[[data-toast]:has([data-description],[data-button])]:col-start-3 in-[[data-toast]:has([data-description],[data-button])]:row-start-2 in-[[data-toast]:has([data-description],[data-button])]:mt-2.5",
    size: "xs",
    variant: "ghost",
  }),
  close:
    "order-last grid size-6 shrink-0 place-items-center rounded-md text-(--toast-muted) hover:bg-(--toast-fill) hover:text-(--toast-fg) in-[[data-toast]:has([data-description],[data-button])]:col-start-5 in-[[data-toast]:has([data-description],[data-button])]:row-start-1 in-[[data-toast]:has([data-description],[data-button])]:-mt-0.5 in-[[data-toast]:has([data-description],[data-button])]:ml-3 in-[[data-toast]:has([data-description],[data-button])]:self-start",
  content:
    "min-w-0 flex-1 in-[[data-toast]:has([data-description],[data-button])]:col-start-2 in-[[data-toast]:has([data-description],[data-button])]:col-end-5 in-[[data-toast]:has([data-description],[data-button])]:row-start-1",
  description:
    "mt-1 line-clamp-3 text-[13px] leading-5 text-(--toast-muted) select-text",
  icon: "flex min-h-5 min-w-5 shrink-0 items-center justify-center in-[[data-toast]:has([data-description],[data-button])]:col-start-1 in-[[data-toast]:has([data-description],[data-button])]:row-start-1 in-[[data-toast]:has([data-description],[data-button])]:mt-0 in-[[data-toast]:has([data-description],[data-button])]:mr-3 in-[[data-toast]:has([data-description],[data-button])]:self-start",
  title: "leading-5 font-medium text-(--toast-fg) select-text",
};

function subscribeToVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => {
    document.removeEventListener("visibilitychange", onChange);
  };
}

/**
 * Draws the toasts in `client/lib/toast-list.ts` meant for it in Radix's toast
 * viewport, which moves the keyboard to them on F8 and keeps a click on one
 * from closing an open dialog or menu; each is announced to a screen reader as
 * it comes up.
 *
 * The window's main toaster (no `id`) stands its toasts at the window's
 * bottom center (`window/window-frame.tsx`), one at a time: a new one takes
 * the place of the last. One that stays until its work is done (a loading
 * toast) or until it is dismissed waits hidden behind it and comes back when
 * it goes. Their surface is the theme's inverse, smoked dark glass in light
 * mode and frosted light in dark mode, so a toast reads apart from whatever
 * page or chat it covers (`.toast-hud` in `styles/globals.css`).
 *
 * A toaster with an `id` shows the toasts sent to it, as a stack of up to
 * `visibleToasts` from its corner: the newest in front, the ones behind
 * peeking out above it, all of them laid out one above the other while the
 * pointer is over them.
 *
 * Every toaster holds its toasts' clocks while the pointer is over one or
 * pressing on one, while the keyboard is on one, and while the window is
 * hidden. How long each one stays is decided in `client/lib/toast.tsx`.
 */
export function Toaster({
  id,
  offset = { bottom: 20 },
  position = "bottom-center",
  style,
  toastClassName = HUD_TOAST,
  visibleToasts = 1,
}: {
  id?: string;
  /** In layout px, from the window's foot and, for `bottom-left`, its left. */
  offset?: { bottom: number; left?: number };
  position?: "bottom-center" | "bottom-left";
  style?: CSSProperties;
  toastClassName?: string;
  visibleToasts?: number;
}) {
  const isDeveloperMode = useDeveloperMode();
  useEffect(() => {
    setToastDeveloperMode(isDeveloperMode);
  }, [isDeveloperMode]);

  const all = useSyncExternalStore(toastList.subscribe, toastList.getToasts);
  const toasts = all.filter((shown) => shown.toasterId === id);
  // Newest first.
  const staying = toasts.filter((shown) => shown.leaving === undefined);
  const isMain = id === undefined;
  useEffect(() => {
    if (!isMain) {
      return;
    }
    for (const older of all
      .filter(
        (shown) => shown.toasterId === undefined && shown.leaving === undefined,
      )
      .slice(1)) {
      if (older.kind !== "loading" && older.duration !== Infinity) {
        toastList.dismiss(older.id);
      }
    }
  }, [all, isMain]);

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

  // A stack's cards by their height in layout px, which lays them out one
  // above the other while it is open.
  const [heights, setHeights] = useState<ReadonlyMap<number, number>>(
    new Map(),
  );
  const measure = (key: number, height: number) => {
    setHeights((known) =>
      known.get(key) === height ? known : new Map(known).set(key, height),
    );
  };
  const isStack = visibleToasts > 1;
  const isExpanded = isStack && (isHovered || isPressed);
  const shown = staying.slice(0, visibleToasts);
  const frontHeight = heights.get(shown[0]?.key ?? -1) ?? 0;
  const openHeight = shown.reduce(
    (total, card, index) =>
      total + (heights.get(card.key) ?? 0) + (index > 0 ? STACK_GAP : 0),
    0,
  );

  // React's style type has no custom properties.
  const sizes = {
    "--front-height": `${frontHeight}px`,
    "--gap": `${STACK_GAP}px`,
    "--width": `${TOAST_WIDTH}px`,
  } as CSSProperties;

  return (
    <ToastPrimitive.Provider>
      <ToastPrimitive.Viewport
        className={cn(
          "fixed z-999999999 w-(--width) outline-none",
          isStack
            ? "transition-[height] duration-400"
            : "pointer-events-none grid -translate-x-1/2",
        )}
        data-stack={isStack || undefined}
        data-toaster={id ?? "main"}
        // Notices are reached by their toasts' own focus, in Tab order; F8
        // takes the keyboard to the main toaster's.
        hotkey={isMain ? undefined : []}
        label={isMain ? undefined : "Notices"}
        ref={followList}
        style={{
          ...sizes,
          ...style,
          bottom: offset.bottom,
          left: position === "bottom-left" ? (offset.left ?? 0) : "50%",
          ...(isStack && { height: isExpanded ? openHeight : frontHeight }),
        }}
      >
        {toasts.map((toast) => {
          const index = staying.indexOf(toast);
          let offsetAbove = 0;
          for (const newer of staying.slice(0, Math.max(index, 0))) {
            offsetAbove += (heights.get(newer.key) ?? 0) + STACK_GAP;
          }
          return (
            <ToastItem
              className={toastClassName}
              index={index}
              isExpanded={isExpanded}
              isPaused={isPaused}
              key={toast.key}
              measure={isStack ? measure : undefined}
              offsetAbove={offsetAbove}
              stackSize={toasts.length}
              swipeDirections={
                position === "bottom-left" ? ["down", "left"] : ["down"]
              }
              toast={toast}
              visibleToasts={visibleToasts}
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
 * Lets a toast be swiped away in `directions`. The app zooms its whole UI with
 * CSS `zoom`, and the pointer's coordinates are on-screen px while the swipe is
 * spent on a `translate` in the toast's own layout px, so the distance is
 * divided by the zoom the toast is drawn at, and the toast stays under the
 * pointer at every zoom (`docs/findings/css-zoom-rect-vs-layout-px.md`).
 * A swipe whose release the page never sees ends at a cancel, a lost capture,
 * or the next move with no button held.
 */
function useSwipe(toast: Toast, directions: readonly SwipeDirection[]) {
  const drag = useRef<{
    axis?: "x" | "y";
    element: HTMLLIElement;
    startedAt: number;
    stopFollowing: () => void;
    x: number;
    y: number;
  }>(undefined);
  useEffect(() => () => drag.current?.stopFollowing(), []);

  const amountOf = (element: HTMLElement) =>
    Number.parseFloat(element.style.getPropertyValue("--swipe-x") || "0") ||
    Number.parseFloat(element.style.getPropertyValue("--swipe-y") || "0");

  const finish = () => {
    const swipe = drag.current;
    if (!swipe) {
      return;
    }
    drag.current = undefined;
    swipe.stopFollowing();
    const { element } = swipe;
    element.removeAttribute("data-swiping");
    if (swipe.axis === undefined) {
      return;
    }
    const distance = Math.abs(amountOf(element));
    const speed = distance / Math.max(Date.now() - swipe.startedAt, 1);
    if (distance > 0 && (distance >= SWIPE_DISTANCE || speed > SWIPE_SPEED)) {
      element.setAttribute("data-swiped", swipe.axis === "x" ? "left" : "down");
      toastList.swipeAway(toast.id);
      return;
    }
    element.style.removeProperty("--swipe-x");
    element.style.removeProperty("--swipe-y");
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
      const zoom = cssZoomOf(swipe.element);
      const x = (event.clientX - swipe.x) / zoom;
      const y = (event.clientY - swipe.y) / zoom;
      if (swipe.axis === undefined) {
        if (Math.max(Math.abs(x), Math.abs(y)) <= SWIPE_AXIS_LOCK) {
          return;
        }
        const axis = Math.abs(x) > Math.abs(y) ? "x" : "y";
        // A drag across the way it swipes is no swipe.
        if (!directions.includes(axis === "x" ? "left" : "down")) {
          finish();
          return;
        }
        swipe.axis = axis;
        swipe.element.setPointerCapture(event.pointerId);
        swipe.element.setAttribute("data-swiping", "");
      }
      if (swipe.axis === "x") {
        swipe.element.style.setProperty("--swipe-x", `${Math.min(x, 0)}px`);
      } else {
        swipe.element.style.setProperty("--swipe-y", `${Math.max(y, 0)}px`);
      }
    },
    onPointerUp: finish,
  };
}

function ToastItem({
  className,
  index,
  isExpanded,
  isPaused,
  measure,
  offsetAbove,
  stackSize,
  swipeDirections,
  toast,
  visibleToasts,
}: {
  className: string;
  /** Its place among the toasts staying, newest first; -1 once on its way out. */
  index: number;
  isExpanded: boolean;
  isPaused: boolean;
  measure?: (key: number, height: number) => void;
  /** How far above the foot it stands while its stack is open. */
  offsetAbove: number;
  stackSize: number;
  swipeDirections: readonly SwipeDirection[];
  toast: Toast;
  visibleToasts: number;
}) {
  useAutoClose(toast, isPaused);
  const swipe = useSwipe(toast, swipeDirections);
  const isFront = index === 0;
  const isVisible = index >= 0 && index < visibleToasts;

  // Measured at its own height, since a card behind the front one is cut to
  // the front one's.
  const element = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    const node = element.current;
    if (!node || !measure) {
      return;
    }
    const height = node.style.height;
    node.style.height = "auto";
    measure(toast.key, node.offsetHeight);
    node.style.height = height;
  }, [measure, toast.key, toast.showings]);

  const icon =
    toast.icon ?? (toast.kind === "default" ? undefined : ICONS[toast.kind]);
  const { action, cancel } = toast;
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

  return (
    // Not Radix's `Toast.Root`, which is a dismissable layer: Escape would
    // close the newest toast, and while one was up an open dialog would never
    // hear Escape at all. Escape belongs to whatever has the focus.
    <li
      aria-atomic
      aria-live="off"
      className={cn(className, toast.classNames?.toast)}
      data-expanded={isExpanded}
      data-front={isFront}
      data-kind={toast.kind}
      data-removed={toast.leaving !== undefined}
      data-swipe-out={toast.leaving === "swiped"}
      data-toast=""
      data-toast-key={toast.key}
      data-visible={isVisible}
      inert={!isVisible}
      ref={element}
      role="status"
      style={
        {
          "--index": Math.max(index, 0),
          "--offset": `${offsetAbove}px`,
          // A modal dialog sets `body { pointer-events: none }`; a toast on
          // screen takes the pointer all the same, so a click on it never
          // falls through to the dialog's overlay.
          pointerEvents: isVisible ? "auto" : "none",
          zIndex: stackSize - Math.max(index, 0),
        } as CSSProperties
      }
      tabIndex={0}
      {...swipe}
    >
      {toast.render ? (
        toast.render(toast.id)
      ) : (
        <>
          {toast.kind !== "loading" && (
            <button
              aria-label="Close toast"
              className={PARTS.close}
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
          {icon !== undefined && icon !== null && (
            <div className={PARTS.icon} data-icon="">
              {icon}
            </div>
          )}
          <div className={PARTS.content} data-content="">
            <div className={PARTS.title} data-title="">
              {textOf(toast.title)}
            </div>
            {toast.description !== undefined && (
              <div className={PARTS.description} data-description="">
                {textOf(toast.description)}
              </div>
            )}
          </div>
          {isToastButton(cancel) ? (
            <ToastActionButton
              button={cancel}
              className={PARTS.cancel}
              data-cancel=""
              onPress={(event) => {
                pressButton(cancel, event, { mayStay: false });
              }}
            />
          ) : (
            cancel
          )}
          {isToastButton(action) ? (
            <ToastActionButton
              button={action}
              className={PARTS.action}
              data-action=""
              onPress={(event) => {
                pressButton(action, event, { mayStay: true });
              }}
            />
          ) : (
            action
          )}
        </>
      )}
    </li>
  );
}

/** A toast's action or cancel. */
function ToastActionButton({
  button,
  className,
  onPress,
  ...data
}: {
  button: ToastButton;
  className: string;
  "data-action"?: string;
  "data-cancel"?: string;
  onPress: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      {...data}
      className={className}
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
 * are often not read.
 */
function ToastAnnouncer({ toasts }: { toasts: readonly Toast[] }) {
  const [words, setWords] = useState("");
  const newest = toasts[0];
  const key = newest?.key;
  const showings = newest?.showings;
  useEffect(() => {
    if (key === undefined) {
      return;
    }
    const card = document.querySelector(`[data-toast-key="${key}"]`);
    setWords(card ? `Notification ${spokenText(card)}` : "");
    const clear = setTimeout(() => {
      setWords("");
    }, ANNOUNCE_MS);
    return () => {
      clearTimeout(clear);
    };
  }, [key, showings]);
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
