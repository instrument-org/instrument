import { zoomAtom } from "@/client/atoms/zoom";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { useChromeCollisionPadding } from "@/client/hooks/use-chrome-inset";
import { usePortalContainer } from "@/client/hooks/use-portal-container";
import {
  WINDOW_SHORTCUTS,
  type WindowShortcutId,
} from "@/shared/window-shortcuts";
import { useAtomValue } from "jotai";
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

/** How long the pointer rests on a control before the first tooltip. */
const OPEN_DELAY_MS = 300;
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
/** The tooltip's side padding, `px-3`, in its own layout px. */
const PADDING_X = 24;

/** What a toolbar tooltip says: its words and, where the control has one, its chord. */
export interface ToolbarTip {
  chord?: WindowShortcutId;
  text: string;
}

interface Shown extends ToolbarTip {
  /** Whether it moves from where the tooltip before it stood. */
  glides: boolean;
  id: string;
  trigger: HTMLElement;
}

interface ToolbarTooltips {
  /** The control at `id` is pressed: its tooltip goes and stays gone until the pointer leaves. */
  press: (id: string) => void;
  /** The pointer moves over, or a visible focus lands on, the control at `id`. */
  reach: (
    id: string,
    trigger: HTMLElement,
    tip: ToolbarTip,
    at: "focus" | "pointer",
  ) => void;
  /** The pointer or the focus leaves the control at `id`. */
  release: (id: string, how: "gone" | "left") => void;
  /** What the control at `id` says changed while its tooltip may be up. */
  retell: (id: string, tip: ToolbarTip) => void;
}

const ToolbarTooltipsContext = createContext<ToolbarTooltips | undefined>(
  undefined,
);

/** The shared toolbar tooltip under this provider, if there is one (`ToolbarTooltipProvider`). */
export function useToolbarTooltips() {
  return useContext(ToolbarTooltipsContext);
}

/**
 * One tooltip for every `ToolbarTooltip` under it. Moving from one control to
 * another on the same line slides it there and swaps its words, so the eye has
 * one thing to follow rather than one tooltip going and another coming. The
 * first one fades in after the pointer rests; after it, a control reached
 * shows at once.
 *
 * It goes on a timer after the pointer leaves, never on a pointer move
 * elsewhere: the toolbar sits over the browser's page, whose guest sends the
 * document no moves, so a tooltip waiting for one would stay up over the page.
 * The timer is also what keeps it up across the gap between two controls.
 */
export function ToolbarTooltipProvider({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const shownRef = useRef<Shown | null>(null);
  const openTimer = useRef<number | undefined>(undefined);
  const pendingId = useRef<string | null>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const hiddenAt = useRef(0);
  const pressedId = useRef<string | null>(null);

  const clearTimers = () => {
    window.clearTimeout(openTimer.current);
    window.clearTimeout(closeTimer.current);
    pendingId.current = null;
  };
  const put = (next: Shown | null) => {
    shownRef.current = next;
    setShown(next);
  };
  const show = (id: string, trigger: HTMLElement, tip: ToolbarTip) => {
    clearTimers();
    const before = shownRef.current;
    put({
      ...tip,
      glides:
        before !== null &&
        before.trigger.isConnected &&
        isSameLine(before.trigger, trigger),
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

  const [tooltips] = useState<ToolbarTooltips>(() => ({
    press: (id) => {
      pressedId.current = id;
      if (shownRef.current?.id === id || pendingId.current === id) {
        hide();
      }
    },
    reach: (id, trigger, tip, at) => {
      if (pressedId.current === id) {
        return;
      }
      if (shownRef.current?.id === id) {
        window.clearTimeout(closeTimer.current);
        return;
      }
      const isWarm =
        at === "focus" ||
        shownRef.current !== null ||
        Date.now() - hiddenAt.current < WARM_MS;
      if (isWarm) {
        show(id, trigger, tip);
        return;
      }
      if (pendingId.current === id) {
        return;
      }
      window.clearTimeout(openTimer.current);
      pendingId.current = id;
      openTimer.current = window.setTimeout(() => {
        show(id, trigger, tip);
      }, OPEN_DELAY_MS);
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
      if (
        now?.id === id &&
        (now.text !== tip.text || now.chord !== tip.chord)
      ) {
        put({ ...now, ...tip });
      }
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

  return (
    <ToolbarTooltipsContext value={tooltips}>
      {children}
      {shown ? <ToolbarTooltipSurface shown={shown} /> : null}
    </ToolbarTooltipsContext>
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

/**
 * The tooltip itself, portalled with the window's other floating content. Its
 * position is on-screen px, since the portal target cancels the window's zoom,
 * and the box inside carries the zoom, so its width is its own layout px.
 * Placed by its left edge with an explicit width, so moving the edge and the
 * width over the same time keeps it centered under the control all the way.
 */
function ToolbarTooltipSurface({ shown }: { shown: Shown }) {
  const container = usePortalContainer();
  const zoom = useAtomValue(zoomAtom);
  const { top: bandDepth } = useChromeCollisionPadding();
  const boxRef = useRef<HTMLDivElement>(null);
  const wordsRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{
    width: number;
    x: number;
    y: number;
  } | null>(null);
  const entry = shown.chord ? WINDOW_SHORTCUTS[shown.chord] : undefined;

  useLayoutEffect(() => {
    const box = boxRef.current;
    const words = wordsRef.current;
    if (!box || !words) {
      return;
    }
    const width = words.offsetWidth + PADDING_X;
    const onScreenWidth = width * zoom;
    const onScreenHeight = box.getBoundingClientRect().height;
    const control = shown.trigger.getBoundingClientRect();
    const center = Math.min(
      Math.max(control.left + control.width / 2, EDGE + onScreenWidth / 2),
      window.innerWidth - EDGE - onScreenWidth / 2,
    );
    const below = control.bottom + SIDE_OFFSET;
    const y =
      below + onScreenHeight > window.innerHeight - EDGE
        ? Math.max(bandDepth, control.top - SIDE_OFFSET - onScreenHeight)
        : below;
    setPlace({ width, x: center - onScreenWidth / 2, y });
  }, [shown, zoom, bandDepth]);

  const glides = shown.glides && place !== null;
  return createPortal(
    <div
      className="pointer-events-none fixed top-0 left-0 z-50"
      style={{
        transform: place
          ? `translate(${place.x}px, ${place.y}px)`
          : "translate(0, -200%)",
        transition: glides ? `transform ${GLIDE}` : undefined,
      }}
    >
      <div
        className="flex items-center justify-center overflow-hidden rounded-md bg-popover py-1.5 text-xs whitespace-nowrap text-popover-foreground shadow-float-md transition-opacity starting:opacity-0"
        data-slot="tooltip-content"
        ref={boxRef}
        role="tooltip"
        style={{
          transition: glides ? `width ${GLIDE}` : FADE_IN,
          width: place?.width,
          zoom: zoom === 1 ? undefined : zoom,
        }}
      >
        <div className="flex w-max items-center gap-2" ref={wordsRef}>
          {shown.text}
          {entry ? <ShortcutKeys accelerator={entry.accelerator} /> : null}
        </div>
      </div>
    </div>,
    container ?? document.body,
  );
}
