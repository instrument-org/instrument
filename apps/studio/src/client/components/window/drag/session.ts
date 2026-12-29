import { isPageElement } from "@/client/lib/page-element";
import { holdKeyboardFromPages } from "@/client/lib/page-keyboard";
import { holdPointerFromPages } from "@/client/lib/page-pointer";
import { focusScreenHome } from "@/client/lib/keyboard-home";
import { atom, getDefaultStore, useAtomValue } from "jotai";
import { useEffect, useLayoutEffect, useRef } from "react";

import { showDrop } from "../sidebar-drop";
import { standInTabsAtom } from "../stand-in-tabs";
import { flyHome, landNow } from "./fly-home";
import {
  FILE_GRAB_PX,
  holds,
  isOffWindow,
  isSlip,
  type Point,
  type Rect,
  scrollSpeed,
  type Span,
  START_PX,
  type Steady,
  type SteadyPick,
  steadyPick,
} from "./landing";
import {
  type ContentHeld,
  type Held,
  type Landing,
  type WindowHeld,
} from "./types";

/**
 * The one drag a window has going: whatever is held, by the pointer, the
 * system's drag or another window's, goes through here, and every place
 * that takes a drop answers through the targets it registers
 * (`useDropTarget`). A drag the pointer holds starts at one distance
 * (`START_PX`), is measured once a frame, scrolls the list under it near the
 * list's ends, and ends in one place for Escape, the window losing focus,
 * and the system taking the pointer away. What letting go would do shows as
 * soon as the pointer is there, with no wait.
 */

/** A drag as the window draws it: what is held, how, where it would land, and where in it the pointer holds it. */
export interface Drag {
  /** Option (Alt) held, as the system's drag last said, which asks for a copy where the drag would move. */
  altKey?: boolean;
  /** Where the press that holds it was, in the window's px, for a drag the pointer holds. */
  from?: Point;
  /** Where in what is held the pointer holds it, in the window's px: a tab's left edge stands `grab.x` left of the pointer. */
  grab: Point;
  held: Held;
  /** The pointer here, the system's drag (files from elsewhere), or main, for another window's tab held over this one. */
  input: "native" | "pointer" | "remote";
  /** Past every edge of this window, where main has what is held. */
  isOff: boolean;
  /** Over a place that would take it but where letting go changes nothing, which says so with the pointer. */
  isRefused?: boolean;
  landing: Landing | undefined;
  /** What was pressed, for a drag the pointer holds, which what is held goes back to. */
  pressed?: HTMLElement | null;
}

export const dragAtom = atom<Drag | undefined>(undefined);

/**
 * Where the pointer is now, in the window's px, which whatever follows it
 * reads every frame (`useDragFrame`) rather than drawing again on each move.
 */
export const dragPoint: Point = { x: 0, y: 0 };

/** A place in the window that takes something held, which the window's own moves land (`setLander`). */
export interface DropTarget {
  /**
   * Lands what it took itself, in place of the window's lander: a target
   * that belongs to a screen, which acts on what the screen shows.
   */
  land?: (held: Held, landing: Landing) => void;
  /**
   * What letting go at a point would do, or nothing, which leaves it to the
   * targets around it; "native" where only the system's drag can hand the
   * files over (a web page, a composer); or "refused" where it is what is
   * under the pointer and letting go there changes nothing, as files over
   * the folder they are in.
   */
  landingAt: (
    point: Point,
    drag: Pick<Drag, "altKey" | "from" | "grab" | "held" | "input">,
  ) => Landing | "native" | "refused" | undefined;
  /** Where it takes drops of what is held, in the window's px, as laid out now. */
  rect: (drag: Pick<Drag, "held">) => Rect | undefined;
  /** A list in it that scrolls while something held nears its ends. */
  scrolls?: { axis: "x" | "y"; element: () => HTMLElement | null | undefined };
  /**
   * The one place a kind held lands, every other target being passed over
   * for it: rows of the Bookmarks page held together, on its outline; a
   * well's head, on the sidebar's list; a section of the side panel, among
   * the panel's sections. Anything else held passes over this
   * target, so it neither lands here nor scrolls its list.
   */
  takes?: "rows" | "section" | "well";
}

const targets = new Set<DropTarget>();

/**
 * Registers a place that takes drops for as long as it is mounted, read as
 * it is at each measure. None while `target` is, and none in a picture of
 * a window (`standInTabsAtom`).
 */
export function useDropTarget(target: DropTarget | undefined) {
  const latest = useRef(target);
  useLayoutEffect(() => {
    latest.current = target;
  });
  const isPicture = useAtomValue(standInTabsAtom) !== undefined;
  const isOn = target !== undefined && !isPicture;
  const scrolls = target?.scrolls !== undefined;
  const lands = target?.land !== undefined;
  const takes = target?.takes;
  useEffect(() => {
    if (!isOn) {
      return;
    }
    const registered: DropTarget = {
      ...(lands
        ? {
            land: (held: Held, landing: Landing) => {
              latest.current?.land?.(held, landing);
            },
          }
        : {}),
      landingAt: (point, drag) => latest.current?.landingAt(point, drag),
      rect: (drag) => latest.current?.rect(drag),
      ...(scrolls
        ? {
            scrolls: {
              axis: latest.current?.scrolls?.axis ?? "y",
              element: () => latest.current?.scrolls?.element(),
            },
          }
        : {}),
      ...(takes === undefined ? {} : { takes }),
    };
    targets.add(registered);
    return () => {
      targets.delete(registered);
    };
  }, [isOn, lands, scrolls, takes]);
}

const frameListeners = new Set<() => void>();

/** Runs after every measure of the drag, for what follows the pointer without drawing again. */
export function useDragFrame(listener: () => void) {
  const latest = useRef(listener);
  useLayoutEffect(() => {
    latest.current = listener;
  });
  useEffect(() => {
    const call = () => {
      latest.current();
    };
    frameListeners.add(call);
    return () => {
      frameListeners.delete(call);
    };
  }, []);
}

/** What the window's own moves do with something let go where it lands, or where nothing takes it (`useDragSystem`). */
type Lander = (held: Held, landing: Landing | undefined) => void;
let lander: Lander | undefined;
export function setLander(next: Lander | undefined) {
  lander = next;
}

/**
 * A drag that main carries past the window's edges as well, a tab's, a
 * split's side's, a whole group's or a link's: told of every move, and asked
 * at the release whether what is held went to another window or a window of
 * its own.
 */
export interface Carry {
  cancel: () => void;
  /** Whether another window draws what is held, for a link, which this one draws at its edge until then; none for what main draws anywhere off the window. */
  isDrawnElsewhere?: () => boolean;
  /** The window goes with the pointer, as a window's only tab takes it: nothing in it can take what is held. */
  followsPointer: boolean;
  move: (event: PointerEvent, isPast: boolean) => void;
  /** Let go past the window, or with the window following: main says whether it went (`gone`) or stays. */
  release: (event: PointerEvent) => Promise<"gone" | "stays">;
}
type Carrier = (
  held: Held,
  event: PointerEvent,
  grab: Point,
) => Carry | undefined;
let carrier: Carrier | undefined;
export function setCarrier(next: Carrier | undefined) {
  carrier = next;
}

interface Session {
  carry: Carry | undefined;
  /** The target the landing is in, which may land it itself (`DropTarget.land`). */
  landedBy?: DropTarget | undefined;
  /** Told each time the landing changes, for a drag whose landing goes back to main. */
  onLanding?: (landing: Landing | undefined) => void;
  drag: Drag;
  /** Each list scrolling under the pointer, since when the pointer has been at its end, and when it last scrolled. */
  scrolling: Map<HTMLElement, { last: number; since: number }>;
  /** What each steady landing (`steadyAt`) kept from the last measure, by the strip or list it is in. */
  steady: Map<string, Steady>;
  /** The steady landings the measure under way has asked about; the rest are forgotten after it. */
  steadyAsked: Set<string>;
  stop: () => void;
  /** A measure waiting for a rest to be done, for a drag with no frame loop of its own. */
  wake?: ReturnType<typeof setTimeout> | undefined;
}

let session: Session | undefined;

/** The drag the window has going, read now. */
export function currentDrag() {
  return session?.drag;
}

function publish(drag: Drag | undefined) {
  const store = getDefaultStore();
  const was = store.get(dragAtom);
  document.documentElement.toggleAttribute(
    "data-drop-refused",
    drag?.isRefused === true && drag.input === "pointer",
  );
  document.documentElement.toggleAttribute(
    "data-drop-opens",
    drag?.input === "pointer" &&
      drag.landing?.kind === "side" &&
      drag.landing.isMiddle === true,
  );
  if (
    was === drag ||
    (was !== undefined &&
      drag !== undefined &&
      was.held === drag.held &&
      was.input === drag.input &&
      was.isOff === drag.isOff &&
      was.isRefused === drag.isRefused &&
      was.grab === drag.grab &&
      JSON.stringify(was.landing) === JSON.stringify(drag.landing))
  ) {
    return;
  }
  store.set(dragAtom, drag);
}

/** How long a drag whose pointer moved with no button down waits for the release before it ends with nothing landing. */
const RELEASE_WAIT_MS = 100;

/**
 * Where what is held lands let go where nothing takes it, in the window or
 * past its edge: a place of Favorites out of Favorites, as Finder's sidebar
 * lets go of one, which only the window it was pressed in does. Anything
 * else lands nowhere.
 */
function landingOverNothing({
  held,
  input,
}: Pick<Drag, "held" | "input">): Landing | undefined {
  return held.kind === "link" && held.place?.favorites && input === "pointer"
    ? { kind: "unfavorite", path: held.place.path }
    : undefined;
}

/** Every target under a point for what is held, the innermost first. */
function targetsAt(point: Point, drag: Pick<Drag, "held">) {
  const { kind } = drag.held;
  const only =
    kind === "rows" || kind === "section" || kind === "well" ? kind : undefined;
  return [...targets]
    .flatMap((target) => {
      if (target.takes !== only) {
        return [];
      }
      const rect = target.rect(drag);
      return rect && holds(rect, point)
        ? [{ area: rect.width * rect.height, target }]
        : [];
    })
    .toSorted((a, b) => a.area - b.area)
    .map(({ target }) => target);
}

/**
 * Where what is held lands at a point, and the target that takes it;
 * "native" where only the system's drag reaches; refused where the target
 * under it would change nothing.
 */
function measure(
  point: Point,
  drag: Pick<Drag, "altKey" | "from" | "grab" | "held" | "input">,
): { by?: DropTarget; landing?: Landing; native?: true; refused?: true } {
  for (const target of targetsAt(point, drag)) {
    const found = target.landingAt(point, drag);
    if (found === "native") {
      return { native: true };
    }
    if (found === "refused") {
      return { refused: true };
    }
    if (found) {
      return { by: target, landing: found };
    }
  }
  return {};
}

/**
 * Where what is held lands among the tabs of a strip or the rows of a list
 * that stand still under it (`steadyPick`), the strip or list named by
 * `key`: a rest on a middle is timed across the drag's measures, and
 * forgotten once a measure leaves that strip or list.
 */
export function steadyAt(
  key: string,
  at: number,
  spans: readonly Span[],
): SteadyPick {
  const current = session;
  const now = performance.now();
  const { next, pick, wakeAt } = steadyPick({
    at,
    now,
    spans,
    was: current?.steady.get(key) ?? {},
  });
  if (current) {
    current.steady.set(key, next);
    current.steadyAsked.add(key);
    // A pointer drag measures every frame; the system's drag and another
    // window's hear of the pointer only as it moves, so they measure again
    // once the rest is done.
    if (
      wakeAt !== undefined &&
      current.drag.input !== "pointer" &&
      current.wake === undefined
    ) {
      current.wake = setTimeout(
        () => {
          current.wake = undefined;
          if (session === current) {
            evaluate(current);
          }
        },
        Math.max(wakeAt - now, 0) + 1,
      );
    }
  }
  return pick;
}

/** Whether a drag the pointer holds is past every edge of the window. */
function isPastWindow({ drag }: Session) {
  return (
    drag.input === "pointer" &&
    isOffWindow(dragPoint, {
      height: window.innerHeight,
      width: window.innerWidth,
    })
  );
}

/** Whether main has what is held, which it does past the window or with the window following the pointer. */
function isCarried(current: Session) {
  return (
    current.carry !== undefined &&
    (current.carry.followsPointer || isPastWindow(current))
  );
}

/** Measures the session where the pointer is now, and shows what it found. */
function evaluate(current: Session) {
  current.steadyAsked.clear();
  const { drag } = current;
  const isPast = isPastWindow(current);
  // Past the window main carries a tab, a side or a group, and the window
  // draws nothing of it; a link stays drawn at the window's edge until
  // another window draws it.
  const isOff =
    isCarried(current) && (current.carry?.isDrawnElsewhere?.() ?? true);
  const measured: ReturnType<typeof measure> =
    isOff || isPast ? {} : measure(dragPoint, drag);
  const { by, refused } = measured;
  const isOverNothing =
    !isOff &&
    measured.landing === undefined &&
    measured.native !== true &&
    refused !== true;
  const landing =
    measured.landing ?? (isOverNothing ? landingOverNothing(drag) : undefined);
  for (const key of current.steady.keys()) {
    if (!current.steadyAsked.has(key)) {
      current.steady.delete(key);
    }
  }
  const changed = JSON.stringify(drag.landing) !== JSON.stringify(landing);
  current.landedBy = by;
  current.drag = {
    ...drag,
    isOff,
    isRefused: refused === true,
    landing,
  };
  if (changed) {
    current.onLanding?.(landing);
  }
  showDrop(landing?.kind === "sidebar" ? landing.drop : undefined);
  publish(current.drag);
  for (const listener of frameListeners) {
    listener();
  }
}

/** Scrolls whatever list of a target the pointer is near the end of, by how long since the last frame. */
function scrollLists(current: Session, now: number) {
  const near = new Set<HTMLElement>();
  for (const target of targetsAt(dragPoint, current.drag)) {
    const scroller = target.scrolls;
    const element = scroller?.element();
    if (!scroller || !element) {
      continue;
    }
    const bounds = element.getBoundingClientRect();
    const isX = scroller.axis === "x";
    const first = isX ? bounds.left : bounds.top;
    const last = isX ? bounds.right : bounds.bottom;
    const at = isX ? dragPoint.x : dragPoint.y;
    // Whether the pointer is in an end's zone at all, read at full speed,
    // since the ease-in starts at nothing and the time in the zone counts
    // from the first frame there.
    if (scrollSpeed({ at, end: last, heldFor: Infinity, start: first }) === 0) {
      continue;
    }
    near.add(element);
    const was = current.scrolling.get(element);
    const since = was?.since ?? now;
    const elapsed = was ? now - was.last : 0;
    current.scrolling.set(element, { last: now, since });
    const speed = scrollSpeed({
      at,
      end: last,
      heldFor: now - since,
      start: first,
    });
    const by = (speed * elapsed) / 1000;
    if (isX) {
      element.scrollLeft += by;
    } else {
      element.scrollTop += by;
    }
  }
  for (const element of current.scrolling.keys()) {
    if (!near.has(element)) {
      current.scrolling.delete(element);
    }
  }
}

/**
 * Ends the session where it stands: nothing lands, and everything it drew
 * goes, but for what flies to its place (`flyHome`).
 */
function end(current: Session, { isCanceled = false } = {}) {
  if (session !== current) {
    return;
  }
  flyHome(current.drag, isCanceled);
  session = undefined;
  current.stop();
  clearTimeout(current.wake);
  showDrop(undefined);
  publish(undefined);
  for (const listener of frameListeners) {
    listener();
  }
}

/**
 * Keeps the click a drag's release makes from choosing what is under it. A
 * release that was a click that slipped (`SLIP_PX`) gives it to what was
 * pressed instead, with the keys held at `up`, whether or not the window
 * hears a click of its own.
 */
function swallowNextClick(slipped?: {
  pressed: HTMLElement | null;
  up: PointerEvent;
}) {
  let isGiven = false;
  const give = () => {
    if (isGiven || !slipped?.pressed?.isConnected) {
      return;
    }
    isGiven = true;
    const { pressed, up } = slipped;
    pressed.dispatchEvent(
      new MouseEvent("click", {
        altKey: up.altKey,
        bubbles: true,
        button: 0,
        cancelable: true,
        clientX: up.clientX,
        clientY: up.clientY,
        ctrlKey: up.ctrlKey,
        detail: 1,
        metaKey: up.metaKey,
        shiftKey: up.shiftKey,
      }),
    );
  };
  const swallow = (click: MouseEvent) => {
    click.stopPropagation();
    click.preventDefault();
    give();
  };
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => {
    window.removeEventListener("click", swallow, { capture: true });
    give();
  }, 0);
}

/** A press as the pointer made it. */
interface Press {
  button: number;
  clientX: number;
  clientY: number;
  /** What was pressed, which a slip's release clicks (`SLIP_PX`). */
  currentTarget?: EventTarget | null;
  isPrimary: boolean;
}

/**
 * A press that becomes a drag once the pointer has moved `START_PX` from
 * it. `begin` says, at that moment, what is held and where in it the press
 * was (from the press, not the pointer now), or nothing to let the press be
 * a click. Returns whether it is listening.
 */
export function pressToDrag(
  press: Press,
  begin: () => undefined | { grab: Point; held: WindowHeld },
): boolean {
  if (
    press.button !== 0 ||
    !press.isPrimary ||
    session?.drag.input === "pointer"
  ) {
    return false;
  }
  const from = { x: press.clientX, y: press.clientY };
  const at = Date.now();
  const pressed =
    press.currentTarget instanceof HTMLElement ? press.currentTarget : null;
  // A page the press brings up takes the keyboard once the press is over,
  // as a click or as the drag it becomes, which holds pages off for itself.
  const letGoOfKeyboard = holdKeyboardFromPages();
  // A page runs in a process of its own, which takes every move over it,
  // and the release, from a press in the window: a bookmark pulled down
  // onto the page under the bar would never move far enough here to be a
  // drag. Pages let the pointer pass from the press, as the drag has them.
  const letPointerGo = holdPointerFromPages("pressing");
  const stop = () => {
    letPointerGo();
    window.removeEventListener("pointermove", onMove, { capture: true });
    window.removeEventListener("pointerup", onEnd, { capture: true });
    window.removeEventListener("pointercancel", onEnd, { capture: true });
  };
  const onEnd = () => {
    stop();
    letGoOfKeyboard();
  };
  const onMove = (move: PointerEvent) => {
    if (!move.isPrimary) {
      return;
    }
    // The button came up where the window never heard it: the press is over.
    if ((move.buttons & 1) === 0) {
      onEnd();
      return;
    }
    if (Math.hypot(move.clientX - from.x, move.clientY - from.y) < START_PX) {
      return;
    }
    stop();
    const started = begin();
    if (started) {
      startPointerDrag(started.held, started.grab, move, {
        at,
        from,
        pressed,
      });
    }
    letGoOfKeyboard();
  };
  window.addEventListener("pointermove", onMove, { capture: true });
  window.addEventListener("pointerup", onEnd, { capture: true });
  window.addEventListener("pointercancel", onEnd, { capture: true });
  return true;
}

/**
 * A press on something that can be held, which past the start becomes it
 * held where the press was in it: `heldOf` says what, at that moment, from
 * where the press was (in the window's px), or nothing to let the press be
 * a click. Every draggable thing in the window starts its drag here.
 */
export function pressToHold(
  event: React.PointerEvent<HTMLElement>,
  heldOf: (pressedAt: Point) => WindowHeld | undefined,
) {
  const element = event.currentTarget;
  const pressedAt = { x: event.clientX, y: event.clientY };
  pressToDrag(event, () => {
    const held = heldOf(pressedAt);
    if (!held) {
      return undefined;
    }
    const bounds = element.getBoundingClientRect();
    return {
      grab: { x: pressedAt.x - bounds.left, y: pressedAt.y - bounds.top },
      held,
    };
  });
}

/** The element a page is drawn in by a frame of its own: a guest's `<webview>`, or an iframe. */
function isPageFrame(element: Element | null): element is HTMLElement {
  return (
    isPageElement(element) ||
    (element instanceof HTMLElement && element.tagName === "IFRAME")
  );
}

/** A drag the pointer holds, from its first movement past the start. */
function startPointerDrag(
  held: WindowHeld,
  grab: Point,
  event: PointerEvent,
  press: { at: number; from: Point; pressed: HTMLElement | null },
) {
  landNow();
  const { from } = press;
  if (session) {
    end(session);
  }
  dragPoint.x = event.clientX;
  dragPoint.y = event.clientY;
  let frame = 0;
  /** The wait for the release after a move that read as no button down. */
  let releaseWait: number | undefined;
  const onMove = (move: PointerEvent) => {
    if (!move.isPrimary || session !== current) {
      return;
    }
    // The button came up where the window never heard it (over another
    // app, or under the system's own menu): the drag is over, and nothing
    // it held lands. Left going, it would follow the bare pointer and land
    // on the next release anywhere, and pages would stay out of the
    // pointer's way (`data-tab-held`) until then. On a Mac, Chromium reads
    // a move's buttons when it handles the move, not when the move was
    // made, so a move made just before the button came up reads as no
    // button too, with the release right behind it: the drag waits a moment
    // (`RELEASE_WAIT_MS`) for that release, which lands as any other.
    if ((move.buttons & 1) === 0) {
      releaseWait ??= window.setTimeout(() => {
        cancel(current);
      }, RELEASE_WAIT_MS);
      return;
    }
    window.clearTimeout(releaseWait);
    releaseWait = undefined;
    dragPoint.x = move.clientX;
    dragPoint.y = move.clientY;
    evaluate(current);
    current.carry?.move(move, isCarried(current));
  };
  const onUp = (up: PointerEvent) => {
    if (!up.isPrimary || session !== current) {
      return;
    }
    dragPoint.x = up.clientX;
    dragPoint.y = up.clientY;
    // Let go where it started, it was a click that slipped: nothing lands,
    // and the click goes to what was pressed rather than to whatever the
    // drag drew under the pointer.
    if (isSlip(from, dragPoint, Date.now() - press.at)) {
      swallowNextClick({ pressed: press.pressed, up });
      cancel(current);
      return;
    }
    swallowNextClick();
    void release(current, up);
  };
  const onCancel = () => {
    cancel(current);
  };
  const onKey = (key: KeyboardEvent) => {
    if (key.key !== "Escape") {
      return;
    }
    key.preventDefault();
    key.stopPropagation();
    cancel(current);
  };
  // A page with the keyboard hears keys, and the window's loss of focus, in
  // a process of its own; on a Mac the window's document then reads as
  // unfocused too. Pages are held off the keyboard for the drag
  // (`holdKeyboardFromPages`), and one that takes it anyway (an agent typing
  // into it) gives it back, so Escape and losing the window still reach the
  // drag here. The keyboard goes home once the drag is over.
  const letGoOfKeyboard = holdKeyboardFromPages();
  let tookKeyboard = false;
  const takeKeyboard = () => {
    const page = document.activeElement;
    if (session === current && isPageFrame(page)) {
      tookKeyboard = true;
      page.blur();
    }
  };
  // Losing the window to another app takes the pointer with it; main's own
  // pictures off the window take nothing, and neither does the keyboard
  // going into a page in the window, which blurs the window too.
  const onBlur = () => {
    if (isPageFrame(document.activeElement)) {
      // Once the page has the keyboard, not while it is moving there.
      window.setTimeout(takeKeyboard, 0);
    } else if (!current.drag.isOff) {
      cancel(current);
    }
  };
  const onHidden = () => {
    if (document.visibilityState === "hidden") {
      cancel(current);
    }
  };
  const tick = (now: number) => {
    if (session !== current) {
      return;
    }
    scrollLists(current, now);
    evaluate(current);
    frame = requestAnimationFrame(tick);
  };
  // A page runs in a process of its own, which would take the pointer and
  // the release with it, so pages let it pass for the drag.
  const letPointerGo = holdPointerFromPages("tab-held");
  const current: Session = {
    carry: undefined,
    drag: {
      from,
      grab,
      held,
      input: "pointer",
      isOff: false,
      landing: undefined,
      pressed: press.pressed,
    },
    scrolling: new Map(),
    steady: new Map(),
    steadyAsked: new Set(),
    stop: () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(releaseWait);
      window.removeEventListener("pointermove", onMove, { capture: true });
      window.removeEventListener("pointerup", onUp, { capture: true });
      window.removeEventListener("pointercancel", onCancel, { capture: true });
      window.removeEventListener("keydown", onKey, { capture: true });
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onHidden);
      letPointerGo();
      letGoOfKeyboard();
      if (tookKeyboard) {
        tookKeyboard = false;
        focusScreenHome({ leaving: false });
      }
    },
  };
  session = current;
  window.addEventListener("pointermove", onMove, { capture: true });
  window.addEventListener("pointerup", onUp, { capture: true });
  window.addEventListener("pointercancel", onCancel, { capture: true });
  window.addEventListener("keydown", onKey, { capture: true });
  window.addEventListener("blur", onBlur);
  document.addEventListener("visibilitychange", onHidden);
  // A page may have taken the keyboard during the press all the same.
  takeKeyboard();
  current.carry = carrier?.(held, event, grab);
  evaluate(current);
  frame = requestAnimationFrame(tick);
}

/** Puts back what is held, landing nothing. */
function cancel(current: Session) {
  if (session !== current) {
    return;
  }
  current.carry?.cancel();
  end(current, { isCanceled: true });
}

/** Lands what is held where it stands: by the target it is in, where that lands what it takes itself, and else by the window's lander. */
function landHeld({ drag, landedBy }: Session) {
  const { held, isRefused, landing } = drag;
  if (landing && landedBy?.land) {
    landedBy.land(held, landing);
  } else if (isRefused !== true) {
    lander?.(held, landing);
  }
}

/** Let go: main says where something carried past the window went, and anything else lands where it is. */
async function release(current: Session, event: PointerEvent) {
  evaluate(current);
  if (session !== current) {
    return;
  }
  const { carry } = current;
  current.stop();
  if (carry && isCarried(current)) {
    // What the window drew for the drag stays until main has said.
    const went = await carry.release(event).catch(() => "stays" as const);
    // A row of Favorites that went nowhere leaves Favorites, as shown.
    if (went === "stays" && session === current) {
      landHeld(current);
    }
    end(current);
    return;
  }
  carry?.cancel();
  landHeld(current);
  end(current);
  // What landed may have moved the keyboard to another side or group, and
  // the press left the caret where it was, or on nothing.
  focusScreenHome({ leaving: false });
}

/**
 * Another window's tab, whole group or link, held over this one by main,
 * which says where the pointer is: measured here as any drag is, and
 * answered with where it lands. None once main says it has gone.
 */
export function followRemote(
  next: undefined | { grab: Point; held: Held; point: Point },
  onLanding: (landing: Landing | undefined) => void,
): Landing | undefined {
  if (!next) {
    if (session?.drag.input === "remote") {
      end(session, { isCanceled: true });
    }
    return undefined;
  }
  dragPoint.x = next.point.x;
  dragPoint.y = next.point.y;
  const current =
    session?.drag.input === "remote" &&
    JSON.stringify(session.drag.held) === JSON.stringify(next.held)
      ? session
      : startSession(next.held, next.grab, "remote");
  current.onLanding = onLanding;
  evaluate(current);
  return current.drag.landing;
}

/** Lands what another window holds over this one where it stands, let go there, and ends the drag. */
export function landRemote() {
  if (session?.drag.input === "remote") {
    const current = session;
    landHeld(current);
    end(current);
  }
}

/**
 * Files or a link from elsewhere held over the window by the system's drag,
 * as it says where the pointer is: where it lands, or "refused" where what
 * is under it would change nothing, which the system's drag says with its
 * pointer. A tab is one of this window's, held by its address field.
 */
export function followNative(
  held: ContentHeld | Extract<Held, { kind: "tab" }>,
  point: Point,
  altKey: boolean,
): Landing | "refused" | undefined {
  dragPoint.x = point.x;
  dragPoint.y = point.y;
  const current =
    session?.drag.input === "native"
      ? session
      : startSession(held, { x: FILE_GRAB_PX, y: 0 }, "native");
  if (current.drag.held !== held || current.drag.altKey !== altKey) {
    current.drag = { ...current.drag, altKey, held };
  }
  evaluate(current);
  return current.drag.isRefused === true ? "refused" : current.drag.landing;
}

/**
 * The system's drag held where letting go is a click that slipped
 * (`isSlip`): drawn at the pointer, landing nowhere.
 */
export function followNativeNowhere(
  held: ContentHeld | Extract<Held, { kind: "tab" }>,
  point: Point,
) {
  dragPoint.x = point.x;
  dragPoint.y = point.y;
  const current =
    session?.drag.input === "native"
      ? session
      : startSession(held, { x: FILE_GRAB_PX, y: 0 }, "native");
  current.landedBy = undefined;
  current.drag = {
    ...current.drag,
    held,
    isOff: false,
    isRefused: false,
    landing: undefined,
  };
  showDrop(undefined);
  publish(current.drag);
  for (const listener of frameListeners) {
    listener();
  }
}

/**
 * The system's drag let go over the window, and the drag over: where it
 * lands, which the caller lands with `land`, the target's own or else the
 * window's; or "refused" where nothing changes.
 */
export function releaseNative(
  point: Point,
  altKey: boolean,
):
  | "refused"
  | undefined
  | { land: (held: Held, landing: Landing) => void; landing: Landing } {
  const current = session;
  if (current?.drag.input !== "native") {
    return undefined;
  }
  dragPoint.x = point.x;
  dragPoint.y = point.y;
  if (current.drag.altKey !== altKey) {
    current.drag = { ...current.drag, altKey };
  }
  evaluate(current);
  const { isRefused, landing } = current.drag;
  const target = current.landedBy;
  end(current);
  if (isRefused === true) {
    return "refused";
  }
  return landing
    ? {
        land:
          target?.land ??
          ((held, at) => {
            lander?.(held, at);
          }),
        landing,
      }
    : undefined;
}

/**
 * Ends a drag that came from elsewhere, landing nothing itself: the system's
 * has left the window or been called off, and another window's was let go
 * where main has this one take it (`receive`).
 */
export function endFromElsewhere(input: "native" | "remote") {
  if (session?.drag.input === input) {
    end(session, { isCanceled: input === "native" });
  }
}

function startSession(held: Held, grab: Point, input: "native" | "remote") {
  if (session) {
    end(session);
  }
  const current: Session = {
    carry: undefined,
    drag: { grab, held, input, isOff: false, landing: undefined },
    scrolling: new Map(),
    steady: new Map(),
    steadyAsked: new Set(),
    stop: () => undefined,
  };
  session = current;
  return current;
}
