import { measureSlots } from "@/client/hooks/use-browser-slot";

/**
 * Holds each side's page at one width through a rail's slide, so what is in
 * it lays out once per slide rather than on every frame. A page takes the
 * width the slide leaves it at on the slide's first frame and keeps it,
 * against the edge of its frame away from the rail: a rail closing uncovers
 * the page already laid out, and a rail opening covers it. The frame around
 * the page follows the slide on every frame, as a window's resize does,
 * which holds nothing, and what is centered in the page or stands at either
 * edge moves with the frame (`FOLLOWS_SLIDE`).
 *
 * Driven on the elements themselves, since a slide is a few hundred
 * milliseconds of frames no render should have to keep up with.
 */
const pages = new Set<HTMLElement>();
/** The pages held now, each with the frame it is held in. */
const heldIn = new Map<HTMLElement, HTMLElement>();
/** The held pages whose parts follow the frame, by it. */
const following = new Map<Element, Following>();
/** The pages a frame has been drawn with: one that comes in with a slide is uncovered as it stands, with nothing to follow from. */
const drawn = new WeakSet<HTMLElement>();
/** The slides under way: what lays each one's rail out as the slide leaves it. */
const slides = new Set<() => () => void>();
/** How many slides have begun since the window opened. */
let slidesBegun = 0;

/** Whether a rail is sliding, and how many slides have begun: a count that has moved on says one came and went. */
export function railSlides() {
  return { begun: slidesBegun, isSliding: slides.size > 0 };
}

/**
 * A part of the window that script lays out from the room there is, which
 * the rail's width alone does not move: taken through a slide with the
 * pages, so the widths to come are read with it laid out for them.
 */
export interface SlidePart {
  /** Takes it through the slide from where `start` read it to where `layOutEnd` laid it out. */
  hold: () => void;
  /** Lays it out as the slides leave it, their rails already at their ends, and returns what puts it back. */
  layOutEnd: () => () => void;
  /** Lets it go once every slide has landed, held or not. */
  letGo: () => void;
  /** Reads where it stands, before anything is moved. */
  start: () => void;
}
const parts = new Set<SlidePart>();

/** Takes a part of the window through every slide. Returns what takes it out again. */
export function holdThroughSlides(part: SlidePart) {
  parts.add(part);
  return () => {
    parts.delete(part);
  };
}

/**
 * Marks a part of a held page that keeps its place in the frame through a
 * slide, moved and never laid out: a column centered in the page, by the
 * most px it is wide, `start` for what stands at its left edge, or `end` for
 * what stands at its right. Without it the part goes where the slide leaves
 * it on the first frame, ahead of the frame's edge. One marked inside
 * another keeps its own place, wherever the one around it goes, and an `end`
 * inside a centered column keeps to the column's right edge.
 */
export const FOLLOWS_SLIDE = "data-follows-slide";

/**
 * Marks the place a web page is drawn over, marked `FOLLOWS_SLIDE` as
 * `start` too. Nothing in a web page can be marked to follow the frame, so
 * the whole of it keeps to the frame's left edge, at the wider of the widths
 * the slide starts and ends at: narrower, it would leave a bare strip in the
 * frame until the rail had crossed it.
 */
export const WIDEST_THROUGH_SLIDE = "data-widest-through-slide";

interface Following {
  /** Each part, with the marked part it is inside of, which moves it too. */
  marked: { part: HTMLElement; within: HTMLElement | undefined }[];
  railSide: "left" | "right";
  /** The page's width through the slide. */
  width: number;
}

// Told of the frame's width after each frame is laid out and before it is
// drawn, so the parts move in the frame the rail does and nothing is read.
const frames = new ResizeObserver((entries) => {
  for (const { contentRect, target } of entries) {
    const follows = following.get(target);
    if (follows) {
      moveMarked(follows, contentRect.width);
    }
  }
  // A web page stands over its place rather than in it, and hears of a move
  // a frame late by itself.
  measureSlots();
});

/** Puts the parts of a held page where they stand in a frame `frameWidth` wide. */
function moveMarked(
  { marked, railSide, width }: Following,
  frameWidth: number,
) {
  const slack = frameWidth - width;
  // The page is against the frame's left edge beside a rail at the right,
  // and its right edge beside one at the left (`holdPageWidths`).
  const pageAt = railSide === "right" ? 0 : slack;
  const placeOf = (part: Element, within?: Element) => {
    const follows = part.getAttribute(FOLLOWS_SLIDE);
    if (follows === "start") {
      return 0;
    }
    if (follows === "end") {
      const columnMax = Number(within?.getAttribute(FOLLOWS_SLIDE));
      const endIn = (room: number) =>
        columnMax > 0 ? (room + Math.min(room, columnMax)) / 2 : room;
      return endIn(frameWidth) - endIn(width);
    }
    // Centered, but never past the frame's left edge: a column laid out for
    // the room to come is wider than the frame at first, and its lines read
    // from their start.
    const margin = Math.max((width - Number(follows)) / 2, 0);
    return Math.max(slack / 2, -margin);
  };
  for (const { part, within } of marked) {
    const by = placeOf(part, within) - (within ? placeOf(within) : pageAt);
    part.style.transform = by === 0 ? "" : `translateX(${by}px)`;
  }
}

function markedIn(page: HTMLElement): Following["marked"] {
  const found = [
    ...page.querySelectorAll<HTMLElement>(`[${FOLLOWS_SLIDE}]`),
  ].filter((part) => part.closest("[inert]") === null);
  return found.map((part) => ({
    part,
    within: found.findLast((other) => other !== part && other.contains(part)),
  }));
}

function followFrame(
  page: HTMLElement,
  frame: HTMLElement,
  held: Pick<Following, "railSide" | "width">,
) {
  if (!drawn.has(page)) {
    return;
  }
  const marked = following.get(frame)?.marked ?? markedIn(page);
  if (marked.length === 0) {
    return;
  }
  for (const { part } of marked) {
    part.style.willChange = "transform";
  }
  following.set(frame, { ...held, marked });
  // Observed anew, which tells of the width it has now.
  frames.unobserve(frame);
  frames.observe(frame);
}

function stopFollowing(frame: HTMLElement) {
  frames.unobserve(frame);
  for (const { part } of following.get(frame)?.marked ?? []) {
    part.style.transform = "";
    part.style.willChange = "";
  }
  following.delete(frame);
}

/**
 * A ref for a page a slide holds: a side's, or one inside it beside a rail
 * of its own (a folder beside its places). It stands alone in the frame it
 * fills, which is a flex row.
 */
export function heldThroughSlides(page: HTMLElement | null) {
  if (!page) {
    return;
  }
  pages.add(page);
  const firstFrame = requestAnimationFrame(() => {
    drawn.add(page);
  });
  return () => {
    cancelAnimationFrame(firstFrame);
    pages.delete(page);
  };
}

function widthOf(element: HTMLElement) {
  return Number.parseFloat(getComputedStyle(element).width);
}

/** Lays the web pages in `page` out at the wider of their width now and the one they have with `page` at `width`. */
function holdWidest(page: HTMLElement, width: number) {
  if (!drawn.has(page)) {
    return;
  }
  const change = width - widthOf(page);
  for (const place of page.querySelectorAll<HTMLElement>(
    `[${WIDEST_THROUGH_SLIDE}]`,
  )) {
    // What the place is in follows the page's width, where a place an
    // earlier slide holds is at its widest already.
    const room = widthOf(place.parentElement ?? page) + change;
    place.style.width = `${Math.max(widthOf(place), room)}px`;
  }
}

function letGo() {
  if (slides.size > 0) {
    return;
  }
  for (const part of parts) {
    part.letGo();
  }
  // Every page held, one whose side has gone out of sight since included.
  for (const [page, frame] of heldIn) {
    page.style.width = "";
    page.style.willChange = "";
    for (const place of page.querySelectorAll<HTMLElement>(
      `[${WIDEST_THROUGH_SLIDE}]`,
    )) {
      place.style.width = "";
    }
    frame.style.overflow = "";
    frame.style.justifyContent = "";
    delete frame.dataset.guestClip;
    stopFollowing(frame);
  }
  heldIn.clear();
}

/** Lays every slide under way out as it leaves the window, reads, and puts it all back. */
function readAtEnds<T>(read: () => T) {
  const putBack = [...slides, ...[...parts].map((part) => part.layOutEnd)].map(
    (each) => each(),
  );
  const found = read();
  for (const each of putBack.toReversed()) {
    each();
  }
  return found;
}

/**
 * Holds the pages through a slide of the rail at `railSide`. `layOutEnd`
 * lays the rail out as the slide leaves it and returns what puts it back,
 * so each page's width to come is read before the first frame, with the
 * rail of every other slide under way at its end as well: two rails that
 * trade places leave the pages where both put them. Returns what lets the
 * pages go, for the slide's landing or its end by any other way.
 *
 * `moved` is what the slide moves, the rail or the row of sides. A page it
 * is inside of keeps its width through the slide and is left alone, and so
 * is a page inside one that is held, which follows the one around it. A
 * page out of sight is laid out when it comes up, and is left alone too.
 */
export function holdPageWidths(
  layOutEnd: () => () => void,
  railSide: "left" | "right",
  moved: Element,
): () => void {
  const beside = [...pages].filter(
    (page) => !page.contains(moved) && page.checkVisibility(),
  );
  const isInsideAnother = (page: HTMLElement) =>
    beside.some((other) => other !== page && other.contains(page));
  const outer = beside.flatMap((page) => {
    const frame = page.parentElement;
    return frame && !isInsideAnother(page) ? [{ frame, page }] : [];
  });
  // A page inside one of those which a slide of its own still holds: the
  // width that slide leaves it at moves with the page around it.
  const inner = beside.flatMap((page) => {
    const frame = heldIn.get(page);
    return frame && isInsideAnother(page) ? [{ frame, page }] : [];
  });
  for (const part of parts) {
    part.start();
  }
  // Each page stands at a fixed width before the end is laid out, so that
  // layout moves the frames alone. A page a slide still under way holds
  // keeps the width it has.
  for (const { frame, page } of outer) {
    if (!heldIn.has(page)) {
      page.style.width = `${widthOf(frame)}px`;
    }
  }
  slides.add(layOutEnd);
  slidesBegun += 1;
  const ends = readAtEnds(() => outer.map(({ frame }) => widthOf(frame)));
  for (const part of parts) {
    part.hold();
  }
  for (const [index, { frame, page }] of outer.entries()) {
    const width = ends[index] ?? 0;
    holdWidest(page, width);
    page.style.width = `${width}px`;
    // A layer of its own, which the frame's changing width moves without
    // painting it again.
    page.style.willChange = "transform";
    frame.style.overflow = "hidden";
    frame.style.justifyContent =
      railSide === "left" ? "flex-end" : "flex-start";
    // A web page in it is cut to the frame as well (`useBrowserSlot`).
    frame.dataset.guestClip = "";
    heldIn.set(page, frame);
    followFrame(page, frame, { railSide, width });
  }
  if (inner.length > 0) {
    // Read with the pages around them at the widths just set.
    const innerEnds = readAtEnds(() =>
      inner.map(({ frame }) => widthOf(frame)),
    );
    for (const [index, { page }] of inner.entries()) {
      page.style.width = `${innerEnds[index] ?? 0}px`;
    }
  }
  return () => {
    if (!slides.delete(layOutEnd)) {
      return;
    }
    // After the effect that ends one slide has started the next, which
    // takes the pages over as they stand.
    queueMicrotask(letGo);
  };
}
