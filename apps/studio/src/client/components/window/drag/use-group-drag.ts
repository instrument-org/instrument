import { isPageElement } from "@/client/lib/page-element";
import { type WindowTab } from "@/shared/window/window-tab";
import { useAtomValue } from "jotai";
import { clamp } from "radashi";

import { stripIndexAt } from "../tab-carry-view";
import {
  type GroupLayout,
  isHomeTab,
  sideIndexOf,
} from "@/shared/window/tab-model";
import { WINDOW_CARD_GAP } from "../window-frame";
import { useWindowTabs } from "../window-tabs";
import { pageLandingOf, type SideShows, type UnderPoint } from "./accepts";
import { liftedSideAtom, liftSide } from "./held-side";
import { heldKeysOf, heldTabsOf } from "./held-tabs";
import {
  edgeAt,
  type HeldInGroup,
  holds,
  onPages,
  pagesReach,
  type Point,
  PRESS_REACH_PX,
  type Rect,
  sideZoneAt,
} from "./landing";
import {
  currentDrag,
  dragAtom,
  dragPoint,
  pressToHold,
  steadyAt,
  useDropTarget,
} from "./session";
import { type Held, type Landing, opensAsBookmark } from "./types";
import { pullOf } from "./use-sidebar-drag";

/**
 * How far past a strip's row, up and down, something held still stands
 * among its tabs: a hand sweeping along the row drifts off it and means
 * nothing by that.
 */
const STRIP_REACH_PX = 14;

/** How much of the top of a side's page stands in for its strip while the side draws none: its tab's own row. */
const SIDE_HEAD_PX = 40;

/** How far in from the row's ends the line across a side's head stands, and how thick. */
const HEAD_LINE_INSET_PX = 8;
const HEAD_LINE_PX = 2;

/**
 * Where a split's side held lands: anywhere over the other side's place it
 * trades places with it, and over its own it stays put. Read from where the
 * sides are laid out, not where they are shown, since the other
 * side shows in this one's place while it is held there (`useSideGlide`).
 */
function swapLandingOf(
  held: Extract<Held, { kind: "side" }>,
  {
    group,
    point,
    row,
  }: { group: string; point: Point; row: HTMLElement | null | undefined },
): Landing | undefined {
  const [left, right] = row?.children ?? [];
  if (
    !row ||
    !(left instanceof HTMLElement) ||
    !right ||
    held.group !== group
  ) {
    return undefined;
  }
  const side =
    point.x < row.getBoundingClientRect().left + left.offsetWidth ? 0 : 1;
  return side === held.side ? undefined : { group, kind: "swap", side };
}

/**
 * The side of a group lifted out of its place, held by its gripper or on its
 * way back, and whether the other side shows in that place, this one being
 * held over its own.
 */
export function useLiftedSide(
  group: string,
  layout: GroupLayout,
): undefined | { isOverOther: boolean; side: 0 | 1 } {
  const landing = useAtomValue(dragAtom)?.landing;
  const lifted = useAtomValue(liftedSideAtom);
  if (
    lifted?.held.group !== group ||
    lifted.tab === undefined ||
    (lifted.phase !== "lifted" && lifted.phase !== "returning")
  ) {
    return undefined;
  }
  const side = sideIndexOf(layout, lifted.tab);
  return side === undefined
    ? undefined
    : {
        isOverOther: landing?.kind === "swap" && landing.group === group,
        side,
      };
}

type SideLanding = Extract<Landing, { kind: "side" }>;

/** The part of a rect inside another, if any. */
function clipped(rect: Rect, by: Rect): Rect | undefined {
  const left = Math.max(rect.left, by.left);
  const top = Math.max(rect.top, by.top);
  const right = Math.min(rect.left + rect.width, by.left + by.width);
  const bottom = Math.min(rect.top + rect.height, by.top + by.height);
  return right > left && bottom > top
    ? { height: bottom - top, left, top, width: right - left }
    : undefined;
}

function rectOf(element: Element | null | undefined): Rect | undefined {
  if (!element) {
    return undefined;
  }
  const { height, left, top, width } = element.getBoundingClientRect();
  return width > 0 && height > 0 ? { height, left, top, width } : undefined;
}

/**
 * A side's strip as a drag draws it: its own tab held along it standing
 * where it would land, the first of it at the pointer and up, the rest
 * making room; or its own tab held anywhere else given up, its neighbors
 * closing over its place. Nothing from elsewhere moves it
 * (`steadyLandingAt`).
 */
export function useSideStrip({
  group,
  side,
  tabs,
}: {
  group: string;
  side: 0 | 1;
  tabs: readonly WindowTab[];
}): {
  carriedKey?: string;
  chosenId?: string;
  heldAt?: { grabX: number; key: string };
  tabs: readonly WindowTab[];
} {
  const drag = useAtomValue(dragAtom);
  const { allTabs } = useWindowTabs();
  const held = drag?.held;
  // A side's only tab, held by its title or its address, brings up no
  // strip for itself to land in: there is nowhere along it to go.
  if (
    held?.kind !== "tab" ||
    held.group !== group ||
    held.side !== side ||
    tabs.length <= 1
  ) {
    return { tabs };
  }
  const landing = drag?.landing;
  if (
    landing?.kind !== "strip" ||
    landing.group !== group ||
    landing.side !== side
  ) {
    return { carriedKey: held.key, tabs };
  }
  const heldTabs = heldTabsOf(held, allTabs);
  const [first] = heldTabs;
  if (!drag || !first) {
    return { tabs };
  }
  const keys = heldKeysOf(held);
  const others = tabs.filter((tab) => !keys.includes(tab.id));
  return {
    chosenId: first.id,
    heldAt: { grabX: drag.grab.x, key: first.id },
    tabs: others.toSpliced(landing.index, 0, ...heldTabs),
  };
}

/** How far outside a strip's first or last tab the line before or after it stands. */
const END_LINE_PX = 2;

/** How far in from the top and bottom of a strip's tabs the line between them stops, as the bookmarks bar's does. */
const LINE_INSET_PX = 6;

/**
 * Where something from elsewhere lands in a strip that stands still under
 * it (`steadyAt`), measured from the pointer: the gap nearest it, with a
 * line there, or for a link or files, the tab whose middle the pointer
 * rests on, which opens it in place of what it shows.
 */
function steadyLandingAt({
  group,
  held,
  point,
  root,
  side,
  tabs,
}: {
  group: string;
  held: Held;
  point: Point;
  root: HTMLElement;
  side: 0 | 1;
  tabs: readonly WindowTab[];
}): Landing | undefined {
  const list = root.querySelector<HTMLElement>("[role=tablist]");
  if (!list) {
    return undefined;
  }
  const keyed = new Map(tabs.map((tab) => [tab.id, tab]));
  const drawn = [
    ...list.querySelectorAll<HTMLElement>("[data-tab-key]"),
  ].flatMap((element) => {
    const tab = keyed.get(element.dataset.tabKey ?? "");
    return tab ? [{ rect: element.getBoundingClientRect(), tab }] : [];
  });
  const mayOpenIn = held.kind === "link" || held.kind === "files";
  const pick = steadyAt(
    `strip:${group}:${String(side)}`,
    point.x,
    drawn.map(({ rect }) => ({
      isTakeable: mayOpenIn,
      size: rect.width,
      start: rect.left,
    })),
  );
  const into = pick.kind === "into" ? drawn[pick.index] : undefined;
  if (into) {
    const { height, left, top, width } = into.rect;
    return {
      group,
      kind: "replace",
      lit: { height, left, top, width },
      side,
      tab: into.tab.id,
    };
  }
  const before = drawn[pick.index - 1];
  const after = drawn[pick.index];
  const bounds = list.getBoundingClientRect();
  const shown =
    root.querySelector("[data-strip-scroller]")?.getBoundingClientRect() ??
    bounds;
  const x = clamp(
    before && after
      ? (before.rect.right + after.rect.left) / 2
      : after
        ? after.rect.left - END_LINE_PX
        : before
          ? before.rect.right + END_LINE_PX
          : bounds.left + END_LINE_PX,
    shown.left + 1,
    shown.right - 1,
  );
  const row = (after ?? before)?.rect ?? bounds;
  return {
    group,
    index: before ? tabs.indexOf(before.tab) + 1 : 0,
    kind: "strip",
    line: {
      height: row.height - LINE_INSET_PX * 2,
      left: x - 1,
      top: row.top + LINE_INSET_PX,
      width: 2,
    },
    side,
  };
}

/**
 * A side's strip as a place to land, and just above or below it. Its own
 * tab held along it stands where its left edge is (`stripIndexAt`), its
 * neighbors making room; a tab, a whole group, files or a link from
 * elsewhere leave it standing still (`steadyLandingAt`).
 *
 * A side of one tab draws no strip, so the row at the top of its page
 * stands in for one: anything held over it, a link or files as well as a
 * piece of the window, lands at the side's end, and the strip comes up for
 * it (`useStripLandsHere`), with its room down that row too, so the strip
 * pushing the row down takes nothing out from under the pointer.
 */
export function useStripTarget({
  group,
  isOn,
  page,
  side,
  strip,
  tabs,
}: {
  group: string;
  /** Whether the strip is up, in the window's tab up. */
  isOn: boolean;
  /** The side's page (`data-side-page`), whose top row is the side's head. */
  page: () => Element | null | undefined;
  side: 0 | 1;
  /** The strip's element (`data-group-tabs`). */
  strip: () => HTMLElement | null | undefined;
  tabs: readonly WindowTab[];
}) {
  /** The side's head, while it has one tab at most. */
  const head = () => {
    const rect = tabs.length <= 1 ? rectOf(page()) : undefined;
    return rect && { ...rect, height: Math.min(rect.height, SIDE_HEAD_PX) };
  };
  useDropTarget(
    isOn
      ? {
          landingAt: (point, { grab, held }) => {
            const root = strip();
            // The row its own sides stand in takes a side (`useSidePagesTarget`).
            if (held.kind === "side" && held.group === group) {
              return undefined;
            }
            // A group lands its tabs in another group's strip, as at a
            // split target, from this window or another.
            if (held.kind === "group" && held.group === group) {
              return undefined;
            }
            if (!root) {
              const top = head();
              // The side's own only tab is on it already.
              return top &&
                !(
                  held.kind === "tab" &&
                  held.group === group &&
                  held.side === side
                )
                ? {
                    group,
                    index: tabs.length,
                    kind: "strip",
                    line: {
                      height: HEAD_LINE_PX,
                      left: top.left + HEAD_LINE_INSET_PX,
                      top: top.top + 1,
                      width: top.width - HEAD_LINE_INSET_PX * 2,
                    },
                    side,
                  }
                : undefined;
            }
            if (
              held.kind !== "tab" ||
              held.group !== group ||
              held.side !== side
            ) {
              return steadyLandingAt({ group, held, point, root, side, tabs });
            }
            const index = stripIndexAt(
              point.x - grab.x,
              tabs.map((tab) => ({ id: tab.id })),
              heldKeysOf(held),
              root,
            );
            return { group, index, kind: "strip", side };
          },
          rect: () => {
            const rect = rectOf(strip());
            const top = head();
            if (!rect) {
              return top;
            }
            const bottom = Math.max(
              rect.top + rect.height + STRIP_REACH_PX,
              top ? top.top + top.height : 0,
            );
            const from = rect.top - STRIP_REACH_PX;
            return { ...rect, height: bottom - from, top: from };
          },
          scrolls: {
            axis: "x",
            element: () =>
              strip()?.querySelector<HTMLElement>("[data-strip-scroller]"),
          },
        }
      : undefined,
  );
}

/** Whether something from elsewhere is held over a side's strip, or over the row that stands in for one, which brings the strip up. */
export function useStripLandsHere(group: string, side: 0 | 1) {
  const landing = useAtomValue(dragAtom)?.landing;
  return (
    landing?.kind === "strip" &&
    landing.group === group &&
    landing.side === side
  );
}

/** What the held thing is to a group's sides: what kind of thing, and where it stands among them, if it is a tab of the group. */
function heldInGroup(
  held: Held,
  group: string,
  layout: GroupLayout,
): HeldInGroup {
  // A side of another group's split brings its tabs as a whole group does.
  if (held.kind === "group" || held.kind === "side") {
    return { kind: "group" };
  }
  // A bookmark or a shortcut opens as its tab wherever a tab from elsewhere
  // lands.
  if (opensAsBookmark(held)) {
    return { kind: "tab" };
  }
  if (held.kind !== "tab") {
    return { kind: "content" };
  }
  const side = held.group === group ? sideIndexOf(layout, held.id) : undefined;
  if (side === undefined) {
    return { kind: "tab" };
  }
  const alone = (layout.sides[side]?.tabs.length ?? 0) <= 1;
  return { isAlone: alone, kind: "tab", side };
}

/**
 * What a side's page has under a point that takes a drop itself
 * (`UnderPoint`): a composer's box and a folder in Files
 * (`data-file-drop-region`), a field that takes words, and anything
 * standing over the page there, as a dialog or a page in a frame of its own
 * does. Files over anything else go to the page's message box, where it has
 * one (`data-message-box`). Nothing else in a page takes a drop, an open
 * file's editor included, so files let go there open beside it as tabs
 * instead of going into it.
 */
function underPointOf(
  page: Element | null | undefined,
  point: Point,
  held: Held["kind"],
): UnderPoint | undefined {
  const under = document.elementFromPoint(point.x, point.y);
  if (
    !page ||
    !under ||
    !page.contains(under) ||
    isPageElement(under) ||
    under.tagName === "IFRAME"
  ) {
    return "over";
  }
  const region = under.closest("[data-file-drop-region]");
  if (region && page.contains(region)) {
    return region.hasAttribute("data-folder-drop") ? "folder" : "box";
  }
  if (held === "files" && hasMessageBox(page)) {
    return "message";
  }
  const isField =
    (under instanceof HTMLElement && under.isContentEditable) ||
    under.closest(
      "textarea, input:not([type]), input[type=text], input[type=search], input[type=url], input[type=email]",
    ) !== null;
  return isField ? "text" : undefined;
}

/** Whether a side's page shows a message box; a screen kept behind the one up has one out of sight. */
function hasMessageBox(page: Element) {
  return [...page.querySelectorAll("[data-message-box]")].some((box) =>
    box.checkVisibility({ visibilityProperty: true }),
  );
}

/**
 * Where a side shows that what is held opens as its last tab: its strip,
 * with the line after the last tab, or the top row of its page while it
 * draws no strip.
 */
function lastTabRowOf(
  strip: Element | null | undefined,
  page: Rect,
): NonNullable<Extract<Landing, { kind: "side" }>["row"]> {
  const lit = rectOf(strip);
  const last = rectOf(
    [...(strip?.querySelectorAll("[data-tab-key]") ?? [])].at(-1),
  );
  const shown = rectOf(strip?.querySelector("[data-strip-scroller]")) ?? lit;
  if (!lit || !shown || !last) {
    return { lit: { ...page, height: Math.min(page.height, SIDE_HEAD_PX) } };
  }
  return {
    line: {
      height: last.height - LINE_INSET_PX * 2,
      left:
        clamp(
          last.left + last.width + END_LINE_PX,
          shown.left + 1,
          shown.left + shown.width - 1,
        ) - 1,
      top: last.top + LINE_INSET_PX,
      width: 2,
    },
    lit,
  };
}

/**
 * A whole group pulled free of the sidebar with the pointer already at a
 * page's outer edge, as the sidebar's reach past its own edge leaves it at
 * the left one: that end waits, arming nothing, until the pointer has been
 * out of its edge once. The pull that freed it (`pullOf`), and the end
 * still waiting.
 */
let freed: { pull: object; waits: 0 | 1 | undefined } | undefined;

/** The end of a group's pages waiting for a whole group held, with the pointer at the edge of `at` or at none. */
function waitingEnd(held: Held, at: 0 | 1 | undefined) {
  const pull = pullOf(held);
  if (!pull) {
    return undefined;
  }
  if (freed?.pull !== pull) {
    freed = { pull, waits: at };
  } else if (freed.waits !== at) {
    freed.waits = undefined;
  }
  return freed.waits;
}

/** What a side shows up, as a drop over its page reads it. */
function sideShows(tab: WindowTab | undefined): SideShows {
  if (tab?.kind === "page") {
    return "site";
  }
  return tab !== undefined && isHomeTab(tab) ? "newTab" : "other";
}

/**
 * A group's sides' pages as a place to land, by one rule (`pageLandingOf`):
 * a lone side's outer edge, and only that, makes a side at that end
 * (`sideZoneAt`), nothing shown before the pointer is there;
 * content goes to whatever in the page takes it (a composer, a field, a web
 * page, a folder in Files); a new tab nobody has written in turns into
 * files or a link; and content anywhere else joins the side under the
 * pointer, shown on that side's tab bar (`lastTabRowOf`). A tab, a bookmark
 * or a whole group from this window lands nowhere on a page but a lone one's edge,
 * which reaches deeper for them
 * (`edgeAt`), a place nowhere on a page at all, and a whole group that
 * came free of the sidebar inside an edge waits until the pointer has been
 * out of it (`waitingEnd`). The margin between an outer page and the
 * window's edge counts as that page's edge (`pagesReach`). A lone side
 * stands aside for the side its edge would make (`slot`), and what is held
 * stays there over the whole of the place left; nothing else in the group
 * is drawn again while something is held over it, so the pages stay put
 * under the pointer.
 */
export function useSidePagesTarget({
  group,
  isOn,
  layout,
  newSlot,
  scroller,
}: {
  group: string;
  /** Whether the group is up, in the window's tab up. */
  isOn: boolean;
  layout: GroupLayout;
  /** The side what is held would make beside a lone one, where the row has room for two. */
  newSlot: (held: Held, side: 0 | 1) => SideLanding["slot"];
  /** The row the sides stand in, scrolling sideways (`data-side-page` under it). */
  scroller: () => HTMLElement | null;
}) {
  const pageOf = (side: number) =>
    scroller()?.querySelector(`[data-side-page="${side}"]`);
  const rowOf = () =>
    scroller()?.querySelector<HTMLElement>("[data-group-sides]");
  /** The place standing open beside a lone side for what is held, the side standing aside for it. */
  const openSlot = () => {
    const was = currentDrag()?.landing;
    return was?.kind === "side" && was.group === group ? was.slot : undefined;
  };
  // Each side's page as much of it as the row shows, scrolled sideways. A
  // lone one is as wide as the row, whether or not it stands aside.
  const pages = () => {
    const shown = rectOf(scroller());
    return layout.sides.flatMap((_, side) => {
      const page = rectOf(pageOf(side));
      const row = layout.sides.length === 1 ? rectOf(rowOf()) : undefined;
      const rect =
        page && row ? { ...page, left: row.left, width: row.width } : page;
      const cut = rect && shown ? clipped(rect, shown) : undefined;
      return cut ? [cut] : [];
    });
  };
  const upOf = (side: number) =>
    layout.sides[side]?.tabs.find((tab) => tab.id === layout.sides[side]?.up);
  useDropTarget(
    isOn
      ? {
          landingAt: (reached, { from, held, input }) => {
            // A group lands on another group's pages, from this window or
            // another.
            if (held.kind === "group" && held.group === group) {
              return undefined;
            }
            if (held.kind === "side" && held.group === group) {
              return swapLandingOf(held, {
                group,
                point: reached,
                row: rowOf(),
              });
            }
            const sides = pages();
            const onto = onPages(reached, sides);
            // The place standing open is as tall as the row, tab bar and all.
            const [lone] = openSlot() === undefined ? [] : sides;
            const point = lone
              ? {
                  x: onto.x,
                  y: clamp(onto.y, lone.top, lone.top + lone.height - 1),
                }
              : onto;
            const at = sides.findIndex((rect) => holds(rect, point));
            const up = upOf(at);
            const was = currentDrag()?.landing;
            const heldIn = heldInGroup(held, group, layout);
            const slot = openSlot();
            const zone = sideZoneAt({
              armed:
                was?.kind === "side" && was.group === group && was.split
                  ? was.side
                  : undefined,
              held: heldIn,
              keep:
                slot === undefined ? undefined : slot.width + WINDOW_CARD_GAP,
              point,
              sides,
              waits: waitingEnd(held, edgeAt({ held: heldIn, point, sides })),
            });
            const landing = pageLandingOf({
              group,
              held,
              input,
              isNearPress:
                from !== undefined &&
                Math.hypot(reached.x - from.x, reached.y - from.y) <
                  PRESS_REACH_PX,
              page: sides[at],
              side: at === 0 || at === 1 ? at : undefined,
              shows: sideShows(up),
              tab: up?.id,
              under:
                input === "native"
                  ? underPointOf(pageOf(at), point, held.kind)
                  : undefined,
              zone,
            });
            if (
              landing !== undefined &&
              landing !== "native" &&
              landing.kind === "side" &&
              landing.split
            ) {
              // The place standing open keeps the width it opened at.
              const opened =
                was?.kind === "side" && was.side === landing.side
                  ? (slot ?? newSlot(held, landing.side))
                  : newSlot(held, landing.side);
              if (opened) {
                return { ...landing, slot: opened };
              }
              // Too narrow to show it open, the half it takes is lit, as
              // tall as the side it makes.
              const row = rectOf(rowOf());
              return row
                ? {
                    ...landing,
                    lit: {
                      ...landing.lit,
                      height: row.height,
                      top: row.top,
                    },
                  }
                : landing;
            }
            return landing !== undefined &&
              landing !== "native" &&
              landing.kind === "side" &&
              !landing.isMiddle
              ? {
                  ...landing,
                  row: lastTabRowOf(
                    scroller()?.querySelector(
                      `[data-group-tabs="${landing.side}"]`,
                    ),
                    landing.lit,
                  ),
                }
              : landing;
          },
          // Read once a frame wherever the pointer is, so a whole group
          // waiting at an edge it came free inside sees the pointer leave
          // it over the strip or past the pages too.
          rect: ({ held }) => {
            if (held.kind === "side" && held.group === group) {
              const row = rectOf(scroller());
              return row && pagesReach([row], window.innerWidth);
            }
            const sides = pages();
            const reach = pagesReach(sides, window.innerWidth);
            if (held.kind === "group") {
              waitingEnd(
                held,
                reach && holds(reach, dragPoint)
                  ? edgeAt({
                      held: { kind: "group" },
                      point: onPages(dragPoint, sides),
                      sides,
                    })
                  : undefined,
              );
            }
            const row = openSlot() === undefined ? undefined : rectOf(rowOf());
            return reach && row
              ? { ...reach, height: row.height, top: row.top }
              : reach;
          },
          scrolls: { axis: "x", element: scroller },
        }
      : undefined,
  );
}

/**
 * A press on a side's tab, which past the start becomes the tab held, by
 * where in the tab the press was.
 */
export function pressSideTab(
  event: React.PointerEvent<HTMLElement>,
  { group, side, tab }: { group: string; side: 0 | 1; tab: WindowTab },
) {
  pressToHold(event, () => ({
    group,
    id: tab.id,
    key: tab.id,
    kind: "tab",
    side,
  }));
}

/** A press on a side's gripper, which past the start becomes the whole side held. */
export function pressSideGripper(
  event: React.PointerEvent<HTMLElement>,
  { group, side }: { group: string; side: 0 | 1 },
) {
  const card = event.currentTarget.closest<HTMLElement>("[data-group-side]");
  pressToHold(event, (pressedAt) => {
    const held = { group, kind: "side", side } as const;
    if (card) {
      liftSide(held, card, pressedAt);
    }
    return held;
  });
}
