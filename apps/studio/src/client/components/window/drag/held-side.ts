import { rpcClient } from "@/client/rpc/client";
import { safe } from "@orpc/client";
import { atom, getDefaultStore } from "jotai";

import { type Point, type Rect } from "./landing";
import { dragAtom } from "./session";
import { type Held, type Landing } from "./types";

type HeldSide = Extract<Held, { kind: "side" }>;

/** How long the side's picture is waited for before the side is lifted without one. */
const PICTURE_WAIT_MS = 250;

/** A split's side held by its gripper, from the press becoming a drag until it stands in its place again. */
export interface LiftedSide {
  /** The side's card where the drag found it, in the window's px. */
  card: Rect;
  held: HeldSide;
  /** Past the window's edge, main has its picture at the pointer (`startSidePicture`). */
  isCarriedOutside?: boolean;
  /**
   * - `taking`: its picture is being taken, so it is still in its place.
   * - `lifted`: out of its place, its picture at the pointer.
   * - `returning`: let go, its picture growing into the place it is to have.
   * - `returned`: in that place, under its picture until its page has drawn.
   */
  phase: "lifted" | "returned" | "returning" | "taking";
  /** The picture, as an address an image can load; none where none came. */
  picture: string | null;
  /** Where in the card the press was. */
  pressedAt: Point;
  /** The tab up on it, which it is told by once the sides have swapped. */
  tab: string | undefined;
}

export const liftedSideAtom = atom<LiftedSide | undefined>(undefined);

/** Whether the lifted side's picture rides at the pointer: over the split and over nothing, where a chip would hide no more. */
export function ridesAsPicture(
  lifted: LiftedSide | undefined,
  landing: Landing | undefined,
) {
  return (
    lifted?.phase === "lifted" &&
    lifted.picture !== null &&
    (landing === undefined || landing.kind === "swap")
  );
}

/** Lifts a side out of its place once its picture is taken, for as long as the drag that begins with `held` lasts. */
export function liftSide(held: HeldSide, card: HTMLElement, pressed: Point) {
  const store = getDefaultStore();
  const { height, left, top, width } = card.getBoundingClientRect();
  const lifted: LiftedSide = {
    card: { height, left, top, width },
    held,
    phase: "taking",
    picture: null,
    pressedAt: { x: pressed.x - left, y: pressed.y - top },
    tab: card.dataset.tabUp,
  };
  store.set(liftedSideAtom, lifted);
  const change = (next: Partial<LiftedSide> | undefined) => {
    store.set(liftedSideAtom, (now) =>
      now?.held === held ? next && { ...now, ...next } : now,
    );
  };

  let isOver = false;
  let landing: Landing | undefined;
  let hasBegun = false;
  const stopWatching = store.sub(dragAtom, () => {
    const drag = store.get(dragAtom);
    if (drag?.held === held) {
      hasBegun = true;
      ({ landing } = drag);
      return;
    }
    if (!hasBegun) {
      return;
    }
    isOver = true;
    stopWatching();
    // Gone to the sidebar or a window of its own, it was a chip by then.
    change(
      ridesAsPicture(store.get(liftedSideAtom), landing)
        ? { phase: "returning" }
        : undefined,
    );
  });

  const lift = (picture: string | null) => {
    clearTimeout(wait);
    if (!isOver && store.get(liftedSideAtom)?.phase === "taking") {
      change({ phase: "lifted", picture });
    }
  };
  const wait = setTimeout(() => {
    lift(null);
  }, PICTURE_WAIT_MS);
  const x = Math.max(Math.round(left), 0);
  const y = Math.max(Math.round(top), 0);
  void safe(
    rpcClient.tabPictures.ofPart.call({
      height: Math.round(height),
      // As much of it as the window shows, scrolled sideways.
      width: Math.round(Math.min(left + width, window.innerWidth)) - x,
      x,
      y,
    }),
  ).then(({ data }) => {
    lift(data ?? null);
  });
}
