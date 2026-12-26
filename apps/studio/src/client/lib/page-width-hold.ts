/**
 * Holds each side's page at one width through a rail's slide, so what is in
 * it lays out once per slide rather than on every frame. A page takes the
 * width the slide leaves it at on the slide's first frame and keeps it,
 * against the edge of its frame away from the rail: a rail closing uncovers
 * the page already laid out, and a rail opening covers it. The frame around
 * the page follows the slide on every frame, as a window's resize does,
 * which holds nothing.
 *
 * Driven on the elements themselves, since a slide is a few hundred
 * milliseconds of frames no render should have to keep up with.
 */
const pages = new Set<HTMLElement>();
/** The pages held now, each with the frame it is held in. */
const heldIn = new Map<HTMLElement, HTMLElement>();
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
 * A ref for a page a slide holds: a side's, or one inside it beside a rail
 * of its own (a folder beside its places). It stands alone in the frame it
 * fills, which is a flex row.
 */
export function heldThroughSlides(page: HTMLElement | null) {
  if (!page) {
    return;
  }
  pages.add(page);
  return () => {
    pages.delete(page);
  };
}

function widthOf(element: HTMLElement) {
  return Number.parseFloat(getComputedStyle(element).width);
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
    frame.style.overflow = "";
    frame.style.justifyContent = "";
    delete frame.dataset.guestClip;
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
    page.style.width = `${ends[index] ?? 0}px`;
    // A layer of its own, which the frame's changing width moves without
    // painting it again.
    page.style.willChange = "transform";
    frame.style.overflow = "hidden";
    frame.style.justifyContent =
      railSide === "left" ? "flex-end" : "flex-start";
    // A web page in it is cut to the frame as well (`useBrowserSlot`).
    frame.dataset.guestClip = "";
    heldIn.set(page, frame);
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
