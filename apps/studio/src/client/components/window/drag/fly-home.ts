import { getDefaultStore } from "jotai";

import { LIST_GAP_PX, roomSnapsAtom } from "../sidebar-drop";
import { holds, type Rect } from "./landing";
import { type Drag } from "./session";
import { type Held } from "./types";

/** How long what was held takes from the pointer to its place, in ms. */
const FLY_MS = 200;
/** How long its picture fades over the thing itself, back in sight there, in ms. */
const FADE_MS = 90;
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
 * it, and a tab's chip back to its tab. A drop that opened or moved it
 * anywhere else draws it there at once.
 */
export function flyHome(drag: Drag, isCanceled: boolean) {
  landNow();
  const { held } = drag;
  const isRow = held.kind === "group" || held.kind === "well";
  const staysPut =
    isCanceled || drag.landing === undefined || drag.isRefused === true;
  if (
    drag.input !== "pointer" ||
    (!isRow && held.kind !== "tab") ||
    !(staysPut || (isRow && drag.landing?.kind === "sidebar")) ||
    matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return;
  }
  const settleRows = isRow && staysPut ? followRows() : undefined;
  const drawn = document.querySelector<HTMLElement>(
    "[data-drag-layer] :is([data-held-row], [data-held-chip], [data-held-window])",
  );
  const rider = drawn?.closest("[data-held]")?.getBoundingClientRect();
  if (!drawn || !rider) {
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
  const from: Rect = {
    height: drawn.offsetHeight,
    left: rider.left,
    top: rider.top,
    width: drawn.offsetWidth,
  };
  // A window's picture shrinks and fades into the row it is of.
  const isWindow = drawn.dataset.heldWindow !== undefined;
  const isTilted = drawn.dataset.heldRow !== undefined;
  const picture = pictureOf(drawn);
  const layer = document.createElement("div");
  layer.ariaHidden = "true";
  layer.inert = true;
  layer.dataset.flyingHome = "";
  layer.className =
    "pointer-events-none fixed inset-0 z-(--layer-drag) overflow-hidden";
  layer.append(picture);
  document.body.append(layer);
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

  let startedAt: number | undefined;
  const step = (now: number) => {
    if (startedAt === undefined) {
      startedAt = now;
      settleRows?.();
    }
    // Read on every frame, since its place moves too: the list closes its
    // room, and a strip opens again where the tab was.
    const home = homeOf(held, drag);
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
    if (isWindow) {
      const scale = between(1, home.rect.height / from.height);
      picture.style.transform = `scale(${scale})`;
      picture.style.opacity = String(1 - done);
    } else {
      // Late, since a strip opens again from nothing where the tab was.
      const width = home.element ? home.rect.width : from.width;
      picture.style.width = `${from.width + (width - from.width) * t ** 3}px`;
      picture.style.rotate = `${isTilted ? HELD_TILT * (1 - done) : 0}deg`;
    }
    if (t < 1) {
      frame = requestAnimationFrame(step);
      return;
    }
    hide(undefined);
    // Its rows come back as the head flown to it goes.
    if (held.kind === "well") {
      home.element?.animate([{ opacity: 0 }, { opacity: 1 }], FADE_MS);
    }
    const fade = picture.animate(
      [{ opacity: isWindow ? 0 : 1 }, { opacity: 0 }],
      { duration: FADE_MS, fill: "forwards" },
    );
    fade.addEventListener("finish", finish, { once: true });
  };
  frame = requestAnimationFrame(step);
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

/** Where what was held stands now, and what draws it there; nothing where it does not show. */
function homeOf(
  held: Held,
  drag: Drag,
): undefined | { element: HTMLElement | undefined; rect: Rect } {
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
  const id =
    held.kind === "group"
      ? held.group
      : held.kind === "well"
        ? held.project
        : undefined;
  const list = document.querySelector("[data-group-list]");
  if (id === undefined || !list) {
    return undefined;
  }
  const named = CSS.escape(id);
  const element = list.querySelector<HTMLElement>(
    held.kind === "group"
      ? `[data-group-row="${named}"]`
      : `:is([data-well="${named}"], [data-unpinned-well="${named}"])`,
  );
  const rect = element?.getBoundingClientRect();
  // Scrolled out of the list, or in a folded well, it shows nowhere.
  return element &&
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
