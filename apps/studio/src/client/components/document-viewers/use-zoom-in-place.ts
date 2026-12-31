import { normalizeWheelDeltaPx } from "@/client/lib/utils";
import { MIN_ZOOM } from "@/client/lib/zoom-levels";
import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";

const GLIDE_MS = 140;
/** How long after its last move a pinch is over, since nothing says so. */
const PINCH_REST_MS = 120;
/** A pinch's largest step: a mouse wheel turned with Control held is one of 100 or so. */
const PINCH_STEP_PX = 25;
/** Frames the library may take to lay its pages out at a new level. */
const LAYOUT_FRAMES = 12;

type Point = { x: number; y: number };

/** A place in the document: a page, and how far across and down it, as shares of its size. */
type Spot = { page: string; pageWidth: number; x: number; y: number };

/** A zoom asked for and not yet laid out. */
type Move = {
  /** Where on screen the spot stays. */
  at: Point;
  isGlide: boolean;
  spot: Spot;
  /** How much larger than laid out the pages were on screen when it was asked for. */
  stretch: number;
};

/**
 * Zooms a document around what is being read, for a library that lays its
 * pages out again at each level from the top of the document down.
 *
 * The pages are laid out once, at the level asked for, and put where the
 * middle of the view is on the same words as before. A transform then carries
 * them from their old size to the new one, and one under the fingers does for
 * a trackpad pinch until it rests. A level that changes on its own (the fit,
 * as the panel is resized) has the top of the view stay on its words.
 */
export function useZoomInPlace({
  contentSelector,
  max,
  onZoom,
  pageIndexAttribute,
  scroller,
  zoom,
}: {
  /** The one element in the scroller that holds every page. */
  contentSelector: string;
  max: number;
  onZoom: (level: number) => void;
  pageIndexAttribute: string;
  scroller: HTMLElement | null;
  zoom: number;
}) {
  const move = useRef<Move | null>(null);
  /** What is at the top of the view, as it was last scrolled or laid out. */
  const top = useRef<null | Spot>(null);
  const glide = useRef<Animation | null>(null);
  const pinch = useRef<null | { at: Point; scale: number; spot: Spot }>(null);
  const frame = useRef(0);

  const content = () =>
    scroller?.querySelector<HTMLElement>(contentSelector) ?? null;

  const spotAt = ({ x, y }: Point): null | Spot => {
    let nearest: null | { away: number; box: DOMRect; page: string } = null;
    for (const page of scroller?.querySelectorAll(`[${pageIndexAttribute}]`) ??
      []) {
      const box = page.getBoundingClientRect();
      const away = Math.max(box.top - y, y - box.bottom, 0);
      if (box.height > 0 && (!nearest || away < nearest.away)) {
        nearest = {
          away,
          box,
          page: page.getAttribute(pageIndexAttribute) ?? "",
        };
      }
    }
    return (
      nearest && {
        page: nearest.page,
        pageWidth: nearest.box.width,
        x: (x - nearest.box.left) / nearest.box.width,
        y: (y - nearest.box.top) / nearest.box.height,
      }
    );
  };

  const pointIn = (across: number, down: number): Point => {
    const box = scroller?.getBoundingClientRect() ?? new DOMRect();
    return { x: box.left + box.width * across, y: box.top + box.height * down };
  };

  const noteTop = () => {
    if (!move.current && !pinch.current && !glide.current) {
      top.current = spotAt(pointIn(0.5, 0));
    }
  };

  /** How much larger than laid out the pages are drawn, in a glide or a pinch under way. */
  const stretchNow = () => {
    const element = content();
    return element ? new DOMMatrix(getComputedStyle(element).transform).a : 1;
  };

  const stopStretching = () => {
    glide.current?.cancel();
    glide.current = null;
    const element = content();
    if (element) {
      element.style.transform = "";
      element.style.transformOrigin = "";
    }
  };

  /** Draws the pages scaled around a point on screen, on top of how they are laid out. */
  const stretch = (scale: number, at: Point) => {
    const element = content();
    if (!element) {
      return;
    }
    element.style.transform = "";
    const box = element.getBoundingClientRect();
    element.style.transformOrigin = `${((at.x - box.left) / box.width) * 100}% ${((at.y - box.top) / box.height) * 100}%`;
    element.style.transform = `scale(${scale})`;
  };

  /** Puts the pages where they belong once they are laid out at the new level. Answers whether they were. */
  const settle = () => {
    const pending = move.current;
    if (!pending || !scroller) {
      return true;
    }
    const { at, isGlide, spot } = pending;
    const drawn = content()?.style.transform ?? "";
    if (drawn) {
      stopStretching();
    }
    const page = scroller.querySelector(
      `[${pageIndexAttribute}="${spot.page}"]`,
    );
    const laidOut = page?.getBoundingClientRect();
    if (!laidOut || Math.abs(laidOut.width - spot.pageWidth) < 0.5) {
      if (drawn) {
        stretch(pending.stretch, at);
      }
      return false;
    }
    move.current = null;
    const placeOf = (box: DOMRect) => ({
      x: box.left + spot.x * box.width,
      y: box.top + spot.y * box.height,
    });
    const place = placeOf(laidOut);
    scroller.scrollBy({
      behavior: "instant",
      left: place.x - at.x,
      top: place.y - at.y,
    });
    const element = content();
    const from = (spot.pageWidth * pending.stretch) / laidOut.width;
    if (
      isGlide &&
      element &&
      page &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      // Where the document ends, the spot can't get all the way there, and
      // the glide carries it the rest.
      const now = placeOf(page.getBoundingClientRect());
      const box = element.getBoundingClientRect();
      // The library may size its pages with CSS `zoom`, which scales lengths.
      const unit = element.currentCSSZoom;
      const transformOrigin = `${((now.x - box.left) / box.width) * 100}% ${((now.y - box.top) / box.height) * 100}%`;
      const animation = element.animate(
        [
          {
            transform: `translate(${(at.x - now.x) / unit}px, ${(at.y - now.y) / unit}px) scale(${from})`,
            transformOrigin,
          },
          { transform: "none", transformOrigin },
        ],
        { duration: GLIDE_MS, easing: "cubic-bezier(0.33, 1, 0.68, 1)" },
      );
      glide.current = animation;
      animation.onfinish = () => {
        if (glide.current === animation) {
          glide.current = null;
          noteTop();
        }
      };
    } else {
      noteTop();
    }
    return true;
  };

  const settleSoon = () => {
    cancelAnimationFrame(frame.current);
    let frames = 0;
    const look = () => {
      frames += 1;
      if (settle()) {
        return;
      }
      if (frames < LAYOUT_FRAMES) {
        frame.current = requestAnimationFrame(look);
      } else {
        move.current = null;
        stopStretching();
        noteTop();
      }
    };
    look();
  };

  const onLevel = useEffectEvent(() => {
    if (!move.current && top.current) {
      move.current = {
        at: pointIn(0.5, 0),
        isGlide: false,
        spot: top.current,
        stretch: 1,
      };
    }
    settleSoon();
  });
  useLayoutEffect(() => {
    onLevel();
  }, [zoom]);

  const onScrolled = useEffectEvent(noteTop);
  const onWheel = useEffectEvent((event: WheelEvent) => {
    if (!event.ctrlKey) {
      return;
    }
    // Chromium would zoom the whole window.
    event.preventDefault();
    if (!pinch.current) {
      const scale = stretchNow();
      stopStretching();
      const at = { x: event.clientX, y: event.clientY };
      const spot = spotAt(at);
      if (!spot || move.current) {
        return;
      }
      pinch.current = { at, scale, spot };
    }
    const delta = normalizeWheelDeltaPx(event);
    const step = Math.max(-PINCH_STEP_PX, Math.min(PINCH_STEP_PX, delta));
    // A pinch comes as a hundred times the logarithm of how far it opened.
    const level = zoom * pinch.current.scale * Math.exp(-step / 100);
    pinch.current.scale = Math.max(MIN_ZOOM, Math.min(max, level)) / zoom;
    stretch(pinch.current.scale, pinch.current.at);
  });
  const onPinched = useEffectEvent(() => {
    const done = pinch.current;
    pinch.current = null;
    if (!done) {
      return;
    }
    if (Math.abs(done.scale - 1) < 0.005) {
      stopStretching();
      return;
    }
    move.current = {
      at: done.at,
      isGlide: false,
      spot: done.spot,
      stretch: done.scale,
    };
    onZoom(zoom * done.scale);
    settleSoon();
  });
  const onGone = useEffectEvent(() => {
    cancelAnimationFrame(frame.current);
  });
  useEffect(() => {
    if (!scroller) {
      return;
    }
    let rest: ReturnType<typeof setTimeout> | undefined;
    const scrolled = () => {
      onScrolled();
    };
    const wheeled = (event: WheelEvent) => {
      onWheel(event);
      if (event.ctrlKey) {
        clearTimeout(rest);
        rest = setTimeout(() => {
          onPinched();
        }, PINCH_REST_MS);
      }
    };
    scroller.addEventListener("scroll", scrolled, { passive: true });
    scroller.addEventListener("wheel", wheeled, { passive: false });
    return () => {
      clearTimeout(rest);
      scroller.removeEventListener("scroll", scrolled);
      scroller.removeEventListener("wheel", wheeled);
      onGone();
    };
  }, [scroller]);

  /** Makes a change of level that glides around the middle of the view. */
  return (change: () => void) => {
    const at = pointIn(0.5, 0.5);
    const from = stretchNow();
    stopStretching();
    const spot = spotAt(at);
    if (spot) {
      move.current = { at, isGlide: true, spot, stretch: from };
      if (from !== 1) {
        stretch(from, at);
      }
    }
    change();
    settleSoon();
  };
}
