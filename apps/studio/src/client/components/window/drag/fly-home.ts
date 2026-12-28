import { getDefaultStore } from "jotai";

import { filledRoomAtom, LIST_GAP_PX, roomSnapsAtom } from "../sidebar-drop";
import { holds, type Rect } from "./landing";
import { HELD_LOOK } from "./tone";
import { type Drag } from "./session";
import { type Held } from "./types";

/** How long what was held takes from the pointer to its place, in ms. */
const FLY_MS = 200;
/** How long its picture fades over the thing itself, back in sight there, in ms. */
const FADE_MS = 90;
/** How long it takes to grow into the side it makes, in ms, as a split's side let go does (`SidePicture`). */
const GROW_MS = 180;
/** How long the row of a group made where something was let go has to come up in the sidebar's list, in ms. */
const ROW_LIMIT_MS = 200;
/** The tilt a row is held at (`Riding`), in degrees, which it loses on the way. */
const HELD_TILT = 1;

const EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/** Ends the flight under way, if any, with everything in its place. */
let land: (() => void) | undefined;

export function landNow() {
  land?.();
}

/**
 * Flies what was held from the pointer to where it stands now, called just
 * before the drag layer stops drawing it: a sidebar row or a project's well
 * into the room it was let go in, or back to its place where nothing took
 * it, a tab's chip back to its tab, and a bookmark's, a folder's or any
 * other link's back to what was pressed for it; and a chip let go between the
 * list's rows into the row of the group made there. What makes a side of its own
 * grows into the place standing open for it (`growInto`). A drop that opened
 * or moved it anywhere else draws it there at once.
 */
export function flyHome(drag: Drag, isCanceled: boolean) {
  landNow();
  const { held, landing } = drag;
  const isRow = held.kind === "group" || held.kind === "well";
  const staysPut =
    isCanceled || landing === undefined || drag.isRefused === true;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return;
  }
  if (!staysPut && landing.kind === "side" && landing.slot !== undefined) {
    growInto();
    return;
  }
  const isChip =
    held.kind === "tab" || held.kind === "link" || held.kind === "folder";
  const goesHome =
    drag.input === "pointer" &&
    (isRow || isChip) &&
    (staysPut || (isRow && landing.kind === "sidebar"));
  const makesRow =
    !staysPut &&
    !isRow &&
    landing.kind === "sidebar" &&
    landing.drop.kind === "between";
  if (!goesHome && !makesRow) {
    return;
  }
  const settleRows = isRow && staysPut ? followRows() : undefined;
  const rider = riderNow();
  if (!rider) {
    if (settleRows) {
      const frame = requestAnimationFrame(() => {
        land = undefined;
        settleRows();
      });
      land = () => {
        land = undefined;
        cancelAnimationFrame(frame);
      };
    }
    return;
  }
  const { drawn, from } = rider;
  const isTilted = drawn.dataset.heldRow !== undefined;
  const picture = pictureOf(drawn);
  const layer = layerOf(picture);
  const stand = ({ left, top }: Pick<Rect, "left" | "top">) => {
    picture.style.left = `${left}px`;
    picture.style.top = `${top}px`;
  };
  Object.assign(picture.style, {
    animation: "none",
    height: `${from.height}px`,
    margin: "0",
    position: "absolute",
    transformOrigin: "0 0",
    width: `${from.width}px`,
  });
  stand(from);

  let hidden: HTMLElement | undefined;
  const hide = (element: HTMLElement | undefined) => {
    if (hidden !== element) {
      hidden?.style.removeProperty("clip-path");
      // Out of sight with whatever keyboard focus it has kept.
      element?.style.setProperty("clip-path", "inset(50%)");
      hidden = element;
    }
  };
  let frame = 0;
  const finish = () => {
    cancelAnimationFrame(frame);
    hide(undefined);
    layer.remove();
    if (land === finish) {
      land = undefined;
    }
  };
  land = finish;

  const calledAt = performance.now();
  let startedAt: number | undefined;
  const step = (now: number) => {
    // Read on every frame, since its place moves too: the list closes its
    // room, and a strip opens again where the tab was.
    const home = makesRow ? madeRowFor(from) : homeOf(held, drag, from);
    if (
      makesRow &&
      !home &&
      startedAt === undefined &&
      now - calledAt < ROW_LIMIT_MS
    ) {
      frame = requestAnimationFrame(step);
      return;
    }
    if (startedAt === undefined) {
      startedAt = now;
      settleRows?.();
    }
    if (!home) {
      finish();
      return;
    }
    hide(home.element);
    const t = Math.min((now - startedAt) / FLY_MS, 1);
    const done = 1 - (1 - t) ** 3;
    const between = (a: number, b: number) => a + (b - a) * done;
    stand({
      left: between(from.left, home.rect.left),
      top: between(from.top, home.rect.top),
    });
    // Late, since a strip opens again from nothing where the tab was.
    const width = home.element ? home.rect.width : from.width;
    picture.style.width = `${from.width + (width - from.width) * t ** 3}px`;
    picture.style.rotate = `${isTilted ? HELD_TILT * (1 - done) : 0}deg`;
    if (t < 1) {
      frame = requestAnimationFrame(step);
      return;
    }
    hide(undefined);
    // Its rows come back as the head flown to it goes.
    if (held.kind === "well") {
      home.element?.animate([{ opacity: 0 }, { opacity: 1 }], FADE_MS);
    }
    const fade = picture.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: FADE_MS,
      fill: "forwards",
    });
    fade.addEventListener("finish", finish, { once: true });
  };
  frame = requestAnimationFrame(step);
}

/** What rides at the pointer, as the drag layer draws it, and where; nothing under the system's own picture of a drag. */
function riderNow(): undefined | { drawn: HTMLElement; from: Rect } {
  const drawn = document.querySelector<HTMLElement>(
    "[data-drag-layer] :is([data-held-row], [data-held-chip])",
  );
  const rider = drawn?.closest("[data-held]")?.getBoundingClientRect();
  return drawn && rider
    ? {
        drawn,
        from: {
          height: drawn.offsetHeight,
          left: rider.left,
          top: rider.top,
          width: drawn.offsetWidth,
        },
      }
    : undefined;
}

/** A layer over the window with what flies in it, out of reach of the pointer and the keyboard. */
function layerOf(...flying: HTMLElement[]) {
  const layer = document.createElement("div");
  layer.ariaHidden = "true";
  layer.inert = true;
  layer.dataset.flyingHome = "";
  layer.className =
    "pointer-events-none fixed inset-0 z-(--layer-drag) overflow-hidden";
  layer.append(...flying);
  document.body.append(layer);
  return layer;
}

/**
 * Grows what was held from the pointer into the place standing open for the
 * side it makes (`data-side-slot`): a card, blank but for the chip fading out
 * at its corner, over the place as it stood, so the side's page, a web page
 * included, comes into sight only once the card fills it.
 */
function growInto() {
  const rider = riderNow();
  const slot = document
    .querySelector("[data-group-up] [data-side-slot]")
    ?.getBoundingClientRect();
  if (!rider || !slot) {
    return;
  }
  const { drawn, from } = rider;
  const place = document.createElement("div");
  place.className = "absolute overflow-hidden rounded-pane bg-ground";
  const tint = document.createElement("div");
  tint.className = "size-full bg-foreground/[0.03]";
  place.append(tint);
  const card = document.createElement("div");
  card.className = `absolute overflow-hidden rounded-pane ${HELD_LOOK}`;
  card.dataset.growing = "";
  const chip = pictureOf(drawn);
  Object.assign(chip.style, {
    boxShadow: "none",
    height: `${from.height}px`,
    width: `${from.width}px`,
  });
  card.append(chip);
  const layer = layerOf(place, card);
  const at = ({ height, left, top, width }: Rect) => ({
    height: `${height}px`,
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
  });
  Object.assign(place.style, at(slot));
  Object.assign(card.style, at(slot));
  const finish = () => {
    layer.remove();
    if (land === finish) {
      land = undefined;
    }
  };
  land = finish;
  chip.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: GROW_MS / 2,
    fill: "forwards",
  });
  card
    .animate([at(from), at(slot)], { duration: GROW_MS, easing: EASING })
    .addEventListener("finish", () => {
      layer
        .animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: FADE_MS,
          fill: "forwards",
        })
        .addEventListener("finish", finish, { once: true });
    });
}

/** A copy of what was held as it is drawn, known by none of its names. */
function pictureOf(drawn: HTMLElement) {
  const picture = drawn.cloneNode(true);
  if (!(picture instanceof HTMLElement)) {
    throw new TypeError("A held element copied as something else");
  }
  for (const element of [picture, ...picture.querySelectorAll("*")]) {
    for (const name of element.getAttributeNames()) {
      if (/^(id|data-(held|drop|group|tab|well|loose))/.test(name)) {
        element.removeAttribute(name);
      }
    }
  }
  return picture;
}

/** Where what was held, `height` tall, stands now, and what draws it there; nothing where it does not show. */
function homeOf(
  held: Held,
  drag: Drag,
  { height }: Pick<Rect, "height">,
): undefined | { element: HTMLElement | undefined; rect: Rect } {
  if (held.kind === "link" || held.kind === "folder") {
    // What was pressed stays in sight through the drag, and its chip goes to
    // it; a menu's row is gone with its menu, and the chip goes at once.
    const rect = drag.pressed?.getBoundingClientRect();
    return rect && rect.height > 0
      ? {
          element: undefined,
          rect: {
            height: rect.height,
            left: rect.left,
            top: rect.top + (rect.height - height) / 2,
            width: rect.width,
          },
        }
      : undefined;
  }
  if (held.kind === "tab") {
    const tab = document.querySelector<HTMLElement>(
      `[data-group-up] [data-tab-key="${CSS.escape(held.key)}"]`,
    );
    if (tab) {
      return { element: tab, rect: tab.getBoundingClientRect() };
    }
    // A side of one tab draws no strip: it goes back to where it was pressed.
    return (
      drag.from && {
        element: undefined,
        rect: {
          height: 0,
          left: drag.from.x - drag.grab.x,
          top: drag.from.y - drag.grab.y,
          width: 0,
        },
      }
    );
  }
  if (held.kind === "group") {
    return listed(`[data-group-row="${CSS.escape(held.group)}"]`);
  }
  if (held.kind === "well") {
    const named = CSS.escape(held.project);
    return listed(
      `:is([data-well="${named}"], [data-unpinned-well="${named}"])`,
    );
  }
  return undefined;
}

/** Where the row of the group that has just filled a room stands (`fillRoom`), for a chip `height` tall, level with its middle; nothing until the list shows it. */
function madeRowFor({ height }: Pick<Rect, "height">) {
  const group = getDefaultStore().get(filledRoomAtom);
  const row =
    group === undefined
      ? undefined
      : listed(`[data-group-row="${CSS.escape(group)}"]`);
  return (
    row && {
      element: row.element,
      rect: {
        height: row.rect.height,
        left: row.rect.left,
        top: row.rect.top + (row.rect.height - height) / 2,
        width: row.rect.width,
      },
    }
  );
}

/** What the sidebar's list has by a selector, and where it stands; nothing where it does not show. */
function listed(selector: string) {
  const list = document.querySelector("[data-group-list]");
  const element = list?.querySelector<HTMLElement>(selector);
  const rect = element?.getBoundingClientRect();
  // Scrolled out of the list, or in a folded well, it shows nowhere.
  return list &&
    element &&
    rect &&
    rect.height > 0 &&
    holds(list.getBoundingClientRect(), {
      x: rect.left + 1,
      y: rect.top + LIST_GAP_PX,
    })
    ? { element, rect }
    : undefined;
}

/**
 * The list's rows, read as they stand moved aside for what is held. What it
 * returns, called once the list has it back, glides each from there to its
 * place.
 */
function followRows() {
  const read = () =>
    new Map(
      [
        ...document.querySelectorAll<HTMLElement>(
          "[data-group-list] [data-drop-item]:not([data-lifted], [data-well-head])",
        ),
      ].flatMap((item) => {
        const inner = item.firstElementChild;
        return inner ? [[item, inner.getBoundingClientRect().top]] : [];
      }),
    );
  const before = read();
  // They glide from where they stand, so the room they moved aside for
  // shuts at once.
  getDefaultStore().set(roomSnapsAtom, true);
  return () => {
    const after = read();
    const movedBy = (item: Element | null | undefined) => {
      const was = item instanceof HTMLElement ? before.get(item) : undefined;
      const now = item instanceof HTMLElement ? after.get(item) : undefined;
      return was === undefined || now === undefined ? 0 : was - now;
    };
    for (const item of after.keys()) {
      // A row in a well goes with the well as far as the well goes.
      const by =
        movedBy(item) -
        movedBy(item.parentElement?.closest("[data-drop-item]"));
      if (Math.abs(by) >= 1 && before.has(item)) {
        item.firstElementChild?.animate(
          [{ translate: `0 ${by}px` }, { translate: "0 0" }],
          { duration: FLY_MS, easing: EASING },
        );
      }
    }
  };
}
