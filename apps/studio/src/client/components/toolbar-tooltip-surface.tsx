import { useChromeCollisionPadding } from "@/client/hooks/use-chrome-inset";
import { usePortalContainer } from "@/client/hooks/use-portal-container";
import { showsFocusRing } from "@/client/lib/focus-ring";
import { onTyped } from "@/client/lib/typing";
import { cn } from "@/client/lib/utils";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

/** How long after one goes that the next shows at once, as Radix's `skipDelayDuration`. */
const WARM_MS = 300;
/** How long one stays after the pointer leaves, so crossing the gap between two controls keeps it up. */
const LINGER_MS = 100;
/** The move from one control to its neighbor. */
const GLIDE = "120ms cubic-bezier(0.2, 0, 0, 1)";
/** The first tooltip's fade in; none follows it out. */
const FADE_IN = "opacity 80ms ease-out";
/** On-screen px between the control and the tooltip, as `TooltipContent`'s `sideOffset`. */
const SIDE_OFFSET = 6;
/** On-screen px kept between the tooltip and the window's sides. */
const EDGE = 8;

/** How a kind of tooltip stands under its control and what its box looks like. */
export interface SharedTooltipLook {
  /** Centered on the control, or from its start: its left edge under it, its top beside it. */
  align: "center" | "start";
  /** The box's own classes: its ground, corners, border and shadow. */
  className: string;
  /** How long the pointer rests on a control before the first one shows. */
  delay: number;
  /** Tooltips of one kind slide into each other; another kind takes over in place. */
  kind: string;
  /** Under the control, the default, or to its right, for a list's rows. */
  side?: "bottom" | "right";
}

/** What a control's tooltip shows and how. */
export interface SharedTip {
  content: ReactNode;
  label?: string;
  look: SharedTooltipLook;
}

interface Shown extends SharedTip {
  /** What brought it up. */
  at: "focus" | "pointer";
  /** Whether it moves from where the tooltip before it stood. */
  glides: boolean;
  id: string;
  trigger: HTMLElement;
}

interface SharedTooltips {
  /** The pointer comes to a control, which ends the quiet typing began. */
  enter: () => void;
  /** The pointer moves over ground with no tooltip of its own: one just gone keeps the next quick. */
  pass: () => void;
  /** The control at `id` is pressed: its tooltip goes and stays gone until the pointer leaves. */
  press: (id: string) => void;
  /** The pointer moves over, or a visible focus lands on, the control at `id`. */
  reach: (
    id: string,
    trigger: HTMLElement,
    tip: SharedTip,
    at: "focus" | "pointer",
  ) => void;
  /** The pointer or the focus leaves the control at `id`, or it goes away. */
  release: (id: string, how: "gone" | "left") => void;
  /** The person types: a tooltip the pointer brought up goes, and none comes back until the pointer comes to a control. */
  typed: () => void;
  /** What the control at `id` shows, again, for when it changed while its tooltip is up. */
  retell: (id: string, tip: SharedTip) => void;
}

const SharedTooltipsContext = createContext<SharedTooltips | undefined>(
  undefined,
);

/** The shared tooltip under this provider, if there is one (`ToolbarTooltipProvider`). */
export function useSharedTooltips() {
  return useContext(SharedTooltipsContext);
}

/**
 * One tooltip for the toolbar's controls and the tab strip's tabs under it,
 * and another for the sidebar's rows.
 * Moving from one control to another of the same kind on the same line slides
 * it there and swaps what it shows, so the eye has one thing to follow rather
 * than one tooltip going and another coming. The first one fades in after the
 * pointer rests; after it, a control reached shows at once.
 *
 * It goes on a timer after the pointer leaves, never on a pointer move
 * elsewhere: the toolbar sits over the browser's page, whose guest sends the
 * document no moves, so a tooltip waiting for one would stay up over the page.
 * The timer is also what keeps it up across the gap between two controls.
 *
 * Typing puts it away, in the window or in a page: a pointer left resting on
 * a row is not asking about it, and the card would stand over the work.
 */
export function ToolbarTooltipProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const shownRef = useRef<Shown | null>(null);
  const openTimer = useRef<number | undefined>(undefined);
  const pendingId = useRef<string | null>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const hiddenAt = useRef(0);
  const pressedId = useRef<string | null>(null);
  const isQuiet = useRef(false);

  const clearTimers = () => {
    window.clearTimeout(openTimer.current);
    window.clearTimeout(closeTimer.current);
    pendingId.current = null;
  };
  const put = (next: Shown | null) => {
    shownRef.current = next;
    setShown(next);
  };
  const show = (
    id: string,
    trigger: HTMLElement,
    tip: SharedTip,
    at: Shown["at"],
  ) => {
    clearTimers();
    const before = shownRef.current;
    put({
      ...tip,
      at,
      glides:
        before !== null &&
        before.look.kind === tip.look.kind &&
        before.trigger.isConnected &&
        (tip.look.side === "right"
          ? isSameColumn(before.trigger, trigger)
          : isSameLine(before.trigger, trigger)),
      id,
      trigger,
    });
  };
  const hide = () => {
    clearTimers();
    if (shownRef.current !== null) {
      hiddenAt.current = Date.now();
      put(null);
    }
  };

  const [tooltips] = useState<SharedTooltips>(() => ({
    enter: () => {
      isQuiet.current = false;
    },
    pass: () => {
      if (
        shownRef.current === null &&
        Date.now() - hiddenAt.current < WARM_MS
      ) {
        hiddenAt.current = Date.now();
      }
    },
    press: (id) => {
      pressedId.current = id;
      if (shownRef.current?.id === id || pendingId.current === id) {
        hide();
      }
    },
    reach: (id, trigger, tip, at) => {
      if (pressedId.current === id || (at === "pointer" && isQuiet.current)) {
        return;
      }
      if (shownRef.current?.id === id) {
        window.clearTimeout(closeTimer.current);
        return;
      }
      if (isContextMenuOpen()) {
        return;
      }
      const isWarm =
        at === "focus" ||
        shownRef.current !== null ||
        Date.now() - hiddenAt.current < WARM_MS;
      if (isWarm) {
        show(id, trigger, tip, at);
        return;
      }
      if (pendingId.current === id) {
        return;
      }
      window.clearTimeout(openTimer.current);
      pendingId.current = id;
      openTimer.current = window.setTimeout(() => {
        show(id, trigger, tip, at);
      }, tip.look.delay);
    },
    release: (id, how) => {
      if (pressedId.current === id) {
        pressedId.current = null;
      }
      if (pendingId.current === id) {
        window.clearTimeout(openTimer.current);
        pendingId.current = null;
      }
      if (shownRef.current?.id !== id) {
        return;
      }
      if (how === "gone") {
        hide();
        return;
      }
      window.clearTimeout(closeTimer.current);
      closeTimer.current = window.setTimeout(hide, LINGER_MS);
    },
    retell: (id, tip) => {
      const now = shownRef.current;
      if (now?.id === id) {
        put({ ...now, ...tip });
      }
    },
    typed: () => {
      isQuiet.current = true;
      if (shownRef.current?.at === "focus") {
        return;
      }
      hide();
      // The next one waits its whole delay again.
      hiddenAt.current = 0;
    },
  }));

  useEffect(() => {
    if (shown === null) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        hide();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", hide);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", hide);
    };
  });

  useEffect(() => clearTimers, []);
  useEffect(() => onTyped(tooltips.typed), [tooltips]);

  return (
    <SharedTooltipsContext value={tooltips}>
      {children}
      {shown ? <SharedTooltipSurface shown={shown} /> : null}
    </SharedTooltipsContext>
  );
}

/**
 * Whether a right-click menu is up. The app's own are not modal, so the rows
 * and tabs around one still take the pointer, and a tooltip of theirs would
 * stand over the menu.
 */
function isContextMenuOpen() {
  return (
    document.querySelector(
      '[data-slot="context-menu-content"][data-state="open"]',
    ) !== null
  );
}

/** Whether two controls sit on one line, which is when the tooltip slides between them. */
function isSameLine(a: HTMLElement, b: HTMLElement) {
  const one = a.getBoundingClientRect();
  const other = b.getBoundingClientRect();
  return (
    Math.abs(one.top + one.height / 2 - (other.top + other.height / 2)) < 4
  );
}

/** Whether two controls stand one over the other, which is when a tooltip beside them slides between them. */
function isSameColumn(a: HTMLElement, b: HTMLElement) {
  const one = a.getBoundingClientRect();
  const other = b.getBoundingClientRect();
  return one.left < other.right && other.left < one.right;
}

/**
 * Handlers for ground between controls, such as a list's rows with nothing to
 * show: while the pointer keeps moving over it after a tooltip goes, the next
 * control reached shows its tooltip at once rather than after the delay.
 */
export function useSharedTooltipGround(tooltips: SharedTooltips | undefined) {
  if (!tooltips) {
    return {};
  }
  return {
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      if (event.pointerType !== "touch" && event.buttons === 0) {
        tooltips.pass();
      }
    },
  };
}

/**
 * Hands a control's tooltip to the shared one while it is up, so what it shows
 * stays in step with the control: a tab's title changing under the pointer
 * changes in the tooltip too. `null` while the control has nothing to say,
 * which takes its tooltip down. Answers the trigger's handlers.
 */
export function useSharedTooltipTrigger(
  tooltips: SharedTooltips | undefined,
  id: string,
  tip: SharedTip | null,
) {
  const isOff = tip === null;
  // Every render, since `content` is a new element each time; the provider
  // takes it only from the control whose tooltip is up.
  useLayoutEffect(() => {
    if (tip) {
      tooltips?.retell(id, tip);
    }
  });
  useEffect(() => {
    if (isOff) {
      tooltips?.release(id, "gone");
    }
  }, [tooltips, id, isOff]);
  useEffect(
    () => () => {
      tooltips?.release(id, "gone");
    },
    [tooltips, id],
  );
  if (!tooltips || !tip) {
    return {};
  }
  return {
    onBlur: () => {
      tooltips.release(id, "left");
    },
    onFocus: (event: React.FocusEvent<HTMLElement>) => {
      // A focus handed back by a closing menu is not a request to read the
      // control (`TooltipTrigger`); a visible one is.
      if (showsFocusRing(event.currentTarget)) {
        tooltips.reach(id, event.currentTarget, tip, "focus");
      }
    },
    onPointerDown: () => {
      tooltips.press(id);
    },
    onPointerEnter: tooltips.enter,
    onPointerLeave: () => {
      tooltips.release(id, "left");
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      // A held pointer is pressing or carrying something.
      if (event.pointerType !== "touch" && event.buttons === 0) {
        tooltips.reach(id, event.currentTarget, tip, "pointer");
      }
    },
  };
}

/**
 * The tooltip itself, portalled with the window's other floating content. Placed by its left edge with an explicit width, so moving the edge and the
 * width over the same time keeps a centered one centered under the control
 * all the way. Its height follows what it shows at once.
 */
function SharedTooltipSurface({ shown }: { shown: Shown }) {
  const container = usePortalContainer();
  const { top: bandDepth } = useChromeCollisionPadding();
  const boxRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{
    width: number;
    x: number;
    y: number;
  } | null>(null);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const content = contentRef.current;
    if (!box || !content) {
      return;
    }
    const placeBox = () => {
      // The box is border-box, so its width has its border in it.
      const width = content.offsetWidth + box.offsetWidth - box.clientWidth;
      const height = content.offsetHeight + box.offsetHeight - box.clientHeight;
      const control = shown.trigger.getBoundingClientRect();
      const fitX = (left: number) =>
        Math.min(Math.max(left, EDGE), window.innerWidth - EDGE - width);
      let x: number;
      let y: number;
      if (shown.look.side === "right") {
        x = fitX(control.right + SIDE_OFFSET);
        const wantedTop =
          shown.look.align === "center"
            ? control.top + control.height / 2 - height / 2
            : control.top;
        y = Math.max(
          bandDepth,
          Math.min(wantedTop, window.innerHeight - EDGE - height),
        );
      } else {
        x = fitX(
          shown.look.align === "center"
            ? control.left + control.width / 2 - width / 2
            : control.left,
        );
        const below = control.bottom + SIDE_OFFSET;
        y =
          below + height > window.innerHeight - EDGE
            ? Math.max(bandDepth, control.top - SIDE_OFFSET - height)
            : below;
      }
      setPlace((before) =>
        before?.width === width && before.x === x && before.y === y
          ? before
          : { width, x, y },
      );
    };
    placeBox();
    // What it shows can change size after it is placed: a picture not yet
    // loaded measures nothing tall, and placed by that it runs off the
    // window's foot once the picture comes in.
    const observer = new ResizeObserver(placeBox);
    observer.observe(content);
    return () => {
      observer.disconnect();
    };
  }, [shown, bandDepth]);

  const glides =
    shown.glides &&
    place !== null &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return createPortal(
    <div
      className="pointer-events-none fixed top-0 left-0 z-(--layer-menu)"
      style={{
        transform: place
          ? `translate(${place.x}px, ${place.y}px)`
          : "translate(0, -200%)",
        transition: glides ? `transform ${GLIDE}` : undefined,
      }}
    >
      <div
        aria-label={shown.label}
        className={cn(
          "overflow-hidden bg-popover text-xs text-popover-foreground starting:opacity-0",
          shown.look.className,
        )}
        data-slot="tooltip-content"
        ref={boxRef}
        role="tooltip"
        style={{
          transition: glides ? `width ${GLIDE}` : FADE_IN,
          width: place?.width,
        }}
      >
        <div className="w-max max-w-80" ref={contentRef}>
          {shown.content}
        </div>
      </div>
    </div>,
    container ?? document.body,
  );
}
