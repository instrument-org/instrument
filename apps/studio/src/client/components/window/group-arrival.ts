import { sidebarOpenAtom } from "@/client/atoms/tab-groups";
import { zoomAtom } from "@/client/atoms/zoom";
import { pageOfSide } from "@/client/lib/keyboard-place";
import { atom, getDefaultStore } from "jotai";

/**
 * How a tab group comes on screen when it was not the person's own switch: a
 * link or files from outside the app (`outside`), or ⌘N (`new`). The group's
 * content settles in from a few pixels toward its sidebar row, or toward the
 * sidebar button while the sidebar is away, opacity doing most of the work,
 * and what came from outside washes as well. Switches made in the window (a
 * row or a tab clicked) have neither.
 */
type ArrivalKind = "new" | "outside";

/** How far the content comes from toward its row (layout px), how small, and how long. */
const SETTLE = { ms: 240, reach: 16, scale: 0.975 } as const;

const SETTLE_EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/**
 * Arrivals from outside this close after the one before are links in a row:
 * only their row or tab washes, and the group does not settle in again.
 */
export const IN_A_ROW_MS = 3000;

/** How long a group marked as arriving has to come up before the mark lapses. */
const ARRIVAL_LAPSE_MS = 1000;

/** How many frames a wash waits for what it lights to be drawn. */
const WASH_WAIT_FRAMES = 30;

/** A group asked for that is to come up as it arrives. */
export interface GroupArrival {
  /** When it was asked for (`performance.now()`). */
  at: number;
  /** The group on screen as it was asked for, which the one coming up is not. */
  before: string | undefined;
  /**
   * The group it brings up, where the window's address named it at once;
   * otherwise the next group to come up, as a new chat's draft is placed in
   * a group of its own a moment later.
   */
  group: string | undefined;
  kind: ArrivalKind;
  /** Whether its content settles in (`settleGroupIn`): not for links in a row. */
  settles: boolean;
}

/**
 * The group about to come up as it arrives, set by what asked for it and
 * taken by the group's view in the commit that shows it.
 */
export const groupArrivalAtom = atom<GroupArrival | null>(null);

/**
 * The group the person was on when a link or files from outside the app
 * took them away, whose sidebar row keeps a faint ring until their first
 * click or key in the window, so they can see the way back.
 */
export const groupLeftAtom = atom<string | null>(null);

/**
 * The group to ring after an arrival from outside (`groupLeftAtom`): the one
 * the person was on, or, over links in a row, the one from before the first
 * of them. One into the group on screen leaves the ring as it is, and none
 * rings while the sidebar is away.
 */
export function groupLeftAfter({
  arrival,
  before,
  isSidebarOpen,
  ringed,
}: {
  arrival: ReturnType<typeof outsideArrival>;
  before: string | undefined;
  isSidebarOpen: boolean;
  ringed: string | null;
}): string | null {
  if (!isSidebarOpen) {
    return null;
  }
  if (
    arrival === "intoGroupOnScreen" ||
    (arrival === "inARow" && ringed !== null)
  ) {
    return ringed;
  }
  return before ?? null;
}

/**
 * Whether `group`, coming up at `now`, is the one an arrival asked for: a
 * group other than the one it was asked from, the one it named where it
 * named one, before the mark lapses. A switch made in the window later
 * never takes it.
 */
export function isArrivalOf(
  arrival: GroupArrival,
  group: string | undefined,
  now: number,
) {
  return (
    now - arrival.at < ARRIVAL_LAPSE_MS &&
    group !== undefined &&
    group !== arrival.before &&
    (arrival.group === undefined || arrival.group === group)
  );
}

/** Whether a mark set at `at` has lapsed by `now`. */
export function hasArrivalLapsed({ at }: GroupArrival, now: number) {
  return now - at >= ARRIVAL_LAPSE_MS;
}

/**
 * What an arrival from outside is, from the group on screen before and after
 * it was put up and when the last one came: into the group on screen, which
 * washes its row and the tab it brought up; one of links in a row, which
 * washes the same in the group it brings up; or a group coming up that
 * settles in and washes its row. `after` is undefined while the group it
 * asked for is yet to be placed.
 */
export function outsideArrival({
  after,
  before,
  lastAt,
  now,
}: {
  after: string | undefined;
  before: string | undefined;
  lastAt: number | undefined;
  now: number;
}): "inARow" | "intoGroupOnScreen" | "settles" {
  if (after !== undefined && after === before) {
    return "intoGroupOnScreen";
  }
  return lastAt !== undefined && now - lastAt < IN_A_ROW_MS
    ? "inARow"
    : "settles";
}

/**
 * What a group's arrival heads from: its row in the sidebar, or the sidebar
 * button while the sidebar is away. Null until it is drawn.
 */
function arrivalSource(group: string): HTMLElement | null {
  if (getDefaultStore().get(sidebarOpenAtom)) {
    return shown(`[data-group-row="${CSS.escape(group)}"]`);
  }
  return shown("[data-app-tab-active] [data-group-up] [data-sidebar-toggle]");
}

function shown(selector: string): HTMLElement | null {
  return (
    [...document.querySelectorAll<HTMLElement>(selector)].find((each) =>
      each.checkVisibility(),
    ) ?? null
  );
}

/**
 * Settles the content of `group` in as it comes up (`ArrivalKind`): from a
 * few pixels toward its row, slightly small, and transparent, on transform
 * and opacity alone. Run before the frame the group is first drawn in. None
 * with reduced motion, and none for a group showing a web page, which is
 * drawn over the window by its slot's measure and would be moved and sized
 * again on every frame of the settle.
 */
export function settleGroupIn(element: HTMLElement, group: string) {
  if (
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    [...element.querySelectorAll("[data-group-side]")].some(
      (side) => pageOfSide(side) !== null,
    )
  ) {
    return;
  }
  const { ms, reach, scale } = SETTLE;
  const box = element.getBoundingClientRect();
  const source = arrivalSource(group)?.getBoundingClientRect();
  // Toward the top of the sidebar, where a new group's row goes, while its
  // row is not drawn yet.
  const from = source
    ? { x: source.left + source.width / 2, y: source.top + source.height / 2 }
    : { x: box.left, y: box.top };
  const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  const length = Math.hypot(from.x - middle.x, from.y - middle.y) || 1;
  const dx = ((from.x - middle.x) / length) * reach;
  const dy = ((from.y - middle.y) / length) * reach;
  // On-screen px from the rects, layout px for the origin inside the zoom.
  const zoom = getDefaultStore().get(zoomAtom);
  const origin = `${(from.x - box.left) / zoom}px ${(from.y - box.top) / zoom}px`;
  element.animate(
    [
      {
        easing: SETTLE_EASE,
        offset: 0,
        opacity: 0,
        transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
        transformOrigin: origin,
      },
      { offset: 0.7, opacity: 1 },
      { offset: 1, opacity: 1, transform: "none", transformOrigin: origin },
    ],
    { duration: ms },
  );
}

/**
 * Washes what an arrival from outside brought up in the brand color for a
 * moment (`[data-arrival-wash]` in globals.css), once it is drawn: the
 * group's row in the sidebar, or the sidebar button while the sidebar is
 * away, and the tab with `tabKey` in its strip where given.
 */
export function washArrival(group: string, tabKey?: string) {
  // A wash asked for after this one takes over its wait.
  cancelAnimationFrame(washWait);
  let frames = 0;
  let rowWashed = false;
  let tabWashed = tabKey === undefined;
  const attempt = () => {
    if (!rowWashed) {
      const source = arrivalSource(group);
      if (source) {
        wash(source);
        rowWashed = true;
      }
    }
    if (!tabWashed && tabKey !== undefined) {
      const tab = shown(
        `[data-app-tab-active] [data-group-up] [data-tab-key="${CSS.escape(tabKey)}"]`,
      );
      if (tab) {
        wash(tab);
        tabWashed = true;
      }
    }
    if ((!rowWashed || !tabWashed) && ++frames < WASH_WAIT_FRAMES) {
      washWait = requestAnimationFrame(attempt);
    }
  };
  washWait = requestAnimationFrame(attempt);
}

/** The frame the latest wash waits on for what it lights to be drawn. */
let washWait = 0;

/**
 * An attribute rather than a class, since the element's className is
 * React's; taken off and put back with a layout read between, so one still
 * washing starts over.
 */
function wash(element: HTMLElement) {
  element.removeAttribute("data-arrival-wash");
  element.getBoundingClientRect();
  element.setAttribute("data-arrival-wash", "");
  const done = (event: AnimationEvent) => {
    if (event.animationName === "arrival-wash") {
      element.removeAttribute("data-arrival-wash");
      element.removeEventListener("animationend", done);
    }
  };
  element.addEventListener("animationend", done);
}

/**
 * Takes the ring off the group a link from outside took the person away from
 * (`groupLeftAtom`), for a chord main answered, which the window never sees
 * as a key.
 */
export function forgetGroupLeft() {
  getDefaultStore().set(groupLeftAtom, null);
}
