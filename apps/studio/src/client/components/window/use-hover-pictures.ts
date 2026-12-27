import { coveringOverlayCountAtom } from "@/client/atoms/guest-coverage";
import { pageZoom } from "@/client/lib/page-zoom";
import { isShownPageBlank, onShownPageLoaded } from "@/client/lib/browser-pool";
import { isPointerHeld } from "@/client/lib/page-pointer";
import { picturePopupsBehind } from "@/client/lib/popup-pool";
import { railSlides } from "@/client/lib/page-width-hold";
import { rpcClient } from "@/client/rpc/client";
import { safe } from "@orpc/client";
import { useStore } from "jotai";
import { useEffect } from "react";

import {
  GROUP_SHOWS,
  groupShows,
  holdPictures,
  readPictures,
  tabShows,
} from "./tab-pictures";
import { groupPictureKey, tabPictureKey } from "@/shared/tab-pictures";
import {
  type GroupLayout,
  groupLayoutOf,
  type WindowTabs,
} from "@/shared/window/tab-model";
import { type WindowTab } from "@/shared/window/window-tab";
import { groupOnScreenAtom, windowTabsAtom } from "./window-tabs";

/** What the pointer comes to when it may be about to hover a tab or a group. */
const HOVERED = 'nav[aria-label="Tab groups"], [data-group-tabs]';

/** How long after a tab or a group comes up its first picture is taken. */
const SETTLE_MS = 800;
/** How long a pointer that has not moved may have been somewhere else. */
const AWAY_MS = 1000;
/** How long something has to have been up to be drawn whole. */
const STILL_MS = 400;
/** The keys that begin a chord, and how often one of them takes a picture. */
const MODIFIERS: ReadonlySet<string> = new Set(["Alt", "Control", "Meta"]);
const KEY_EVERY_MS = 2000;
/** How soon a picture something stood in the way of is tried again, and how often. */
const RETRY_MS = 1000;
const RETRIES = 5;

/**
 * What stands over the group on screen and would be in its picture: menus,
 * tooltips and popovers, a toast, the strip in the middle of a drag, a side
 * opening or closing, or a page's own picture while the page loads again.
 */
const OVER =
  '[data-radix-popper-content-wrapper], [role="tooltip"], [data-toast], [data-side-empty], [data-returning-page]';

/** What is up in the window: a group as it is laid out. */
interface Up {
  group: string;
  layout: GroupLayout;
}

/**
 * Keeps small pictures of the groups and tabs this window has had up, for
 * the cards shown on hovering them (`GroupRow`, `TabStrip`). One is taken:
 *
 * - as the pointer comes to the sidebar or a strip, where the next thing it
 *   does may be to leave what is up, and before any card is over it;
 * - as a modifier key goes down, which may begin a chord that leaves it;
 * - a moment after something comes up, so whatever was seen has one;
 * - and a moment after a page on screen finishes loading, so a picture
 *   taken while it was still drawing is replaced.
 *
 * A frame asked for as something is left can come back showing what came up
 * instead, so one is kept only when what is up never changed between asking
 * for it and getting it, and none is taken of what has only just come up.
 * Nothing is taken while something stands over the group, or while a page in
 * it has yet to draw its first page, which keeps the picture it had. One a
 * rail slid during, which a chord's own modifier can ask for, shows the page
 * partway across its place, so it is dropped and taken again. The
 * pictures other windows took, and those of an earlier run, are read in as
 * the pointer arrives, so a card has its picture at once.
 */
export function useHoverPictures() {
  const store = useStore();
  useEffect(() => watchForPictures(store), [store]);
}

/** Takes and reads the pictures of a window; answers what stops it. */
function watchForPictures(store: ReturnType<typeof useStore>) {
  const upNow = (): undefined | Up => {
    const group = store.get(groupOnScreenAtom);
    return group === undefined
      ? undefined
      : { group, layout: groupLayoutOf(store.get(windowTabsAtom), group) };
  };
  // How often what is up has changed, and when it last did.
  let changes = 0;
  let changedAt = Date.now();
  let isTaking = false;
  /** Takes what is up, unless something is over it or a page in it has drawn nothing; answers whether it could. */
  const take = (): boolean => {
    if (
      isTaking ||
      Date.now() - changedAt < STILL_MS ||
      document.visibilityState === "hidden" ||
      store.get(coveringOverlayCountAtom) > 0 ||
      isPointerHeld("tab-held") ||
      isShownPageBlank() ||
      railSlides().isSliding ||
      document.querySelector(OVER)
    ) {
      return false;
    }
    const up = upNow();
    const parts = up ? partsOf(up) : [];
    if (parts.length === 0) {
      return false;
    }
    const before = changes;
    const slidesBefore = railSlides().begun;
    isTaking = true;
    void picturePopupsBehind()
      .then(() => safe(rpcClient.tabPictures.take.call({ parts })))
      .then(async ({ data: id }) => {
        isTaking = false;
        if (railSlides().begun !== slidesBefore) {
          soon(SETTLE_MS, RETRIES);
          return;
        }
        // Something that came over the group while the frame was on its way,
        // such as a hover card opening, may be in it.
        if (
          id === null ||
          id === undefined ||
          changes !== before ||
          document.querySelector(OVER)
        ) {
          return;
        }
        const { data } = await safe(rpcClient.tabPictures.keep.call({ id }));
        await holdPictures(store, data ?? []);
      });
    return true;
  };
  const read = () => readPictures(store, wantedOf(store.get(windowTabsAtom)));

  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = (delay: number, left: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!take() && left > 0) {
        soon(RETRY_MS, left - 1);
      }
    }, delay);
  };

  let last = upNow();
  const onChange = () => {
    const now = upNow();
    const was = last;
    last = now;
    if (was?.group === now?.group && isEqualUp(was, now)) {
      return;
    }
    changes += 1;
    changedAt = Date.now();
    soon(SETTLE_MS, RETRIES);
  };
  const stops = [
    store.sub(groupOnScreenAtom, onChange),
    store.sub(windowTabsAtom, onChange),
    onShownPageLoaded(() => {
      soon(SETTLE_MS, RETRIES);
    }),
  ];
  soon(SETTLE_MS, RETRIES);

  let keyTakenAt = 0;
  // Where the pointer last moved, and when. One that went over a page sends
  // the window nothing meanwhile, so a pause counts as having been away.
  let hovered: Element | null = null;
  let movedAt = 0;
  const onPointerMove = ({ target }: PointerEvent) => {
    const here = target instanceof Element ? target.closest(HOVERED) : null;
    const isArrival =
      here !== null && (here !== hovered || Date.now() - movedAt > AWAY_MS);
    hovered = here;
    movedAt = Date.now();
    if (isArrival) {
      take();
      void read();
    }
  };
  const onKeyDown = ({ key, repeat }: KeyboardEvent) => {
    if (
      !repeat &&
      MODIFIERS.has(key) &&
      Date.now() - keyTakenAt > KEY_EVERY_MS
    ) {
      keyTakenAt = Date.now();
      take();
    }
  };
  document.addEventListener("pointermove", onPointerMove, { passive: true });
  window.addEventListener("keydown", onKeyDown, { capture: true });
  void read();
  return () => {
    clearTimeout(timer);
    document.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("keydown", onKeyDown, { capture: true });
    for (const stop of stops) {
      stop();
    }
  };
}

const isEqualUp = (one: undefined | Up, other: undefined | Up) =>
  one === undefined || other === undefined
    ? one === other
    : groupShows(one.layout) === groupShows(other.layout);

/** Every group's and tab's picture there could be. */
function wantedOf(state: WindowTabs) {
  const groups = new Set(
    state.tabs.flatMap(({ group }) => (group === undefined ? [] : [group])),
  );
  return [
    ...[...groups].map((group) => ({
      key: groupPictureKey(group),
      shows: GROUP_SHOWS,
    })),
    ...state.tabs.map((tab) => ({
      key: tabPictureKey(tab.id),
      shows: tabShows(tab),
    })),
  ];
}

/**
 * The group drawn now and what each of its sides has up, where they stand in
 * the window. Nothing where the window draws other than `up`.
 */
function partsOf({ group, layout }: Up) {
  const row = document.querySelector("[data-group-up] [data-group-sides]");
  const view = row?.parentElement?.getBoundingClientRect();
  const cards = row ? [...row.querySelectorAll("[data-group-side]")] : [];
  if (
    !row ||
    !view ||
    cards.length !== layout.sides.length ||
    cards.some(
      (card, side) =>
        card.getAttribute("data-tab-up") !== layout.sides[side]?.up,
    )
  ) {
    return [];
  }
  const parts = [
    {
      element: row,
      key: groupPictureKey(group),
      shows: GROUP_SHOWS,
      // Its strips name every tab, not only the ones up.
      tabs: layout.sides.flatMap(({ tabs }) => tabs),
    },
    ...layout.sides.flatMap((side, at) => {
      const tab = side.tabs.find((each) => each.id === side.up);
      const element = cards[at]?.querySelector("[data-side-page]");
      return tab && element
        ? [
            {
              element,
              key: tabPictureKey(tab.id),
              shows: tabShows(tab),
              tabs: [tab],
            },
          ]
        : [];
    }),
  ];
  return parts.flatMap(({ element, key, shows, tabs }) => {
    const rect = seenOf(element.getBoundingClientRect(), view);
    return rect ? [{ key, pages: pagesIn(element, tabs), rect, shows }] : [];
  });
}

/** The addresses of the web pages seen in `element`, which draws `tabs`: theirs, and those a chat's cards show pictures of. */
function pagesIn(element: Element, tabs: readonly WindowTab[]) {
  return [
    ...tabs.flatMap((tab) => (tab.kind === "page" ? [tabShows(tab)] : [])),
    ...[...element.querySelectorAll("[data-page-picture]")].flatMap(
      (card) => card.getAttribute("data-page-picture") ?? [],
    ),
  ];
}

/** What of `box` the row of sides shows, in the window's whole px, which main pictures it by; a side scrolled mostly out of it has no picture. */
function seenOf(box: DOMRect, view: DOMRect) {
  const zoom = pageZoom();
  const x = Math.ceil(Math.max(box.left, view.left, 0) * zoom);
  const y = Math.ceil(Math.max(box.top, view.top, 0) * zoom);
  const width =
    Math.floor(Math.min(box.right, view.right, innerWidth) * zoom) - x;
  const height =
    Math.floor(Math.min(box.bottom, view.bottom, innerHeight) * zoom) - y;
  return width < 100 || height < 100 || width < box.width * zoom * 0.6
    ? undefined
    : { height, width, x, y };
}
