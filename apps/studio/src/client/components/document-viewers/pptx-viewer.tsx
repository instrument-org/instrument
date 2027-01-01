import { speakerNotesShownAtom } from "@/client/atoms/speaker-notes";
import { cn } from "@/client/lib/utils";
import { MAX_ZOOM } from "@/client/lib/zoom-levels";
import {
  type PptxViewerController,
  type PresentationSlide,
  type PresentationSearchResult,
  ReactPptxViewer,
  usePptxPresentation,
} from "@extend-ai/react-pptx";
import { NoteIcon } from "@phosphor-icons/react/Note";
import { PlayIcon } from "@phosphor-icons/react/Play";
import { useAtom } from "jotai";
import { type CSSProperties, use, useEffect, useRef, useState } from "react";

import { FileLoading } from "../file-loading";
import { PptxSlideshow } from "./pptx-slideshow";
import { useFitWidth } from "./use-fit-width";
import { useVisiblePage } from "./use-visible-page";
import { useZoomInPlace } from "./use-zoom-in-place";
import { ViewerBody } from "./viewer-surface";
import {
  ViewerFindControl,
  ViewerPageControl,
  ViewerRailToggle,
  ViewerRowEnds,
  ViewerToolbar,
  ViewerToolbarButton,
  ViewerToolbarSpacer,
  ViewerZoomControl,
} from "./viewer-toolbar";

import "@extend-ai/react-pptx/styles.css";

import "./pptx-viewer.css";

// OOXML measures slide geometry in English Metric Units.
const EMU_PER_PIXEL = 9525;

// The width of a thumbnail in the slide rail, in CSS pixels.
const THUMBNAIL_WIDTH = 88;

// The library insets its slide surface by 34px (18px once the *window* is under
// 760px wide, which has nothing to do with how wide this panel is). That inset
// is width the fit has already handed to the slide, so the slide overhangs the
// surface by exactly that much: Chrome keeps the leading inset and drops the
// trailing one from the scroll region, which reads as a slide pushed right.
// Studio's gutter comes from the fit instead, so the horizontal inset goes.
const VIEWPORT_STYLE = {
  paddingInline: 0,
  // Where a scrollbar takes layout space, reserving it on both edges keeps the
  // gutter even, and keeps a slide sitting near the panel's height from
  // resizing itself in a loop as the scrollbar appears and disappears.
  scrollbarGutter: "stable both-edges",
} satisfies CSSProperties;

type Deck = {
  slideAspectRatio: number;
  slideCount: number;
  slideWidth: number;
};

export function PptxViewer({ url }: { filename: string; url: string }) {
  // Parsed here rather than by the viewer, which takes a deck parsed for it in
  // place of the one on screen without clearing the slides or moving them. A
  // new url is the same file saved again, and its last deck stays till then.
  const { error, presentation } = usePptxPresentation(url);
  const [railOpen, setRailOpen] = useState(false);
  // What the deck turned out to be, once it has parsed: the number of slides
  // the count and the rail work from, and the width one slide occupies at 100%
  // zoom, which is what fit-width scales against. Absent until then, so the
  // controls that would otherwise read "1 / 1" at 100% -- a description of no
  // document at all -- are not on screen to be read.
  //
  // Held through a reload rather than cleared with the URL: a save replaces the
  // deck in place, and the count and zoom of the deck on screen are still the
  // truest thing available while its next version parses.
  const [deck, setDeck] = useState<Deck | null>(null);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<PresentationSearchResult[]>([]);
  const [activeMatch, setActiveMatch] = useState(0);
  const [controller, setController] = useState<null | PptxViewerController>(
    null,
  );
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  // `controller.setFitMode` cannot drive this: `zoom` below is a controlled
  // prop, so whatever the library computes for a fit mode is overwritten by
  // the next render with our own number. Fitting therefore means computing the
  // number ourselves and continuing to hand it over.
  //
  // Measured off the library's own slide surface rather than the element around
  // it, so the width the fit scales against is the width the slide is laid out
  // in -- scrollbar included, since that is the one part of it the panel's own
  // box cannot see.
  const { fit, isFit, selectZoom, zoom } = useFitWidth({
    container: viewport,
    contentWidth: deck?.slideWidth ?? 0,
    initialFit: true,
    url,
  });
  const glideTo = useZoomInPlace({
    contentSelector: "[data-rpv-virtual-sizer]",
    max: MAX_ZOOM,
    onZoom: selectZoom,
    pageIndexAttribute: "data-rpv-slide-index",
    scroller: viewport,
    zoom,
  });
  // Read off the scroll position rather than taken from the library's own
  // `onSlideChange`, which reports whichever slide shows the most area. In a
  // panel tall enough for two slides that is the slide below the one being
  // read, from a pixel past the top of the deck onwards.
  const slideIndex =
    useVisiblePage({
      pageIndexAttribute: "data-rpv-slide-index",
      scrollElement: viewport,
    }) - 1;

  // Navigating by scrolling the list, rather than through the library's
  // `goToSlide` or its controlled `slideIndex` prop. Both of those early-return
  // unless the target differs from the library's *own* idea of the current
  // slide, which is the largest-visible-area reading this viewer does not use;
  // where the two disagree, asking it to move does nothing at all.
  //
  // Every slide keeps a positioned wrapper in the list whether or not its
  // content is currently mounted, so the one to scroll to can be taken by
  // index without measuring a stride or waiting for a render.
  const goToSlide = (index: number, behavior: ScrollBehavior = "smooth") => {
    const items = viewport?.querySelectorAll("[data-rpv-list-item]");
    if (!items?.length) {
      return;
    }
    items[Math.max(0, Math.min(index, items.length - 1))]?.scrollIntoView({
      behavior,
      block: "start",
    });
  };

  // `controller.search` is synchronous and imperative, so it runs on the input
  // event rather than in an effect watching `query`, which would both lag a
  // render behind and re-run the search whenever the controller identity moved.
  const runSearch = (target: PptxViewerController, next: string) => {
    if (next === "") {
      target.clearSearchHighlights();
      setMatches([]);
      return;
    }
    setMatches(target.search(next));
    setActiveMatch(0);
  };

  const handleQueryChange = (next: string) => {
    setQuery(next);
    if (controller) {
      runSearch(controller, next);
    }
  };

  const current = matches[activeMatch];
  // Which match was gone to last, so a save that finds it again leaves the
  // reader where they have scrolled to since.
  const matchKey = JSON.stringify([query, activeMatch]);
  const revealedRef = useRef("");
  useEffect(() => {
    if (!current) {
      revealedRef.current = "";
    } else if (controller) {
      void controller.highlightSearchResult(
        current,
        revealedRef.current === matchKey
          ? { scrollIntoView: false }
          : undefined,
      );
      revealedRef.current = matchKey;
    }
  }, [controller, current, matchKey]);

  const goToMatch = (delta: number) => {
    if (matches.length === 0) {
      return;
    }
    setActiveMatch((index) => {
      const next = (index + delta) % matches.length;
      return next < 0 ? next + matches.length : next;
    });
  };

  // A glance at the file (`ViewerRowEnds`) leaves its room to the slides.
  const isGlance = use(ViewerRowEnds) !== null;
  const [wantsNotes, setWantsNotes] = useAtom(speakerNotesShownAtom);
  const hasNotes =
    !isGlance &&
    presentation?.document.slides.some((slide) => notesOf(slide) !== "");
  const [slideshowFrom, setSlideshowFrom] = useState<null | number>(null);

  // Thrown rather than rendered so it reaches the surface's `CatchBoundary`,
  // which owns the "preview unavailable" card for every viewer.
  if (error) {
    throw error;
  }

  return (
    <>
      <ViewerToolbar>
        <ViewerRailToggle
          onToggle={() => {
            setRailOpen((open) => !open);
          }}
          open={railOpen}
        />
        {deck && (
          <ViewerPageControl
            count={deck.slideCount}
            label="slide"
            onPageChange={(page) => {
              goToSlide(page - 1);
            }}
            page={slideIndex + 1}
          />
        )}
        <ViewerToolbarSpacer />
        {deck && (
          <ViewerZoomControl
            isFit={isFit}
            onFit={() => {
              glideTo(fit);
            }}
            onZoomChange={(level) => {
              glideTo(() => {
                selectZoom(level);
              });
            }}
            zoom={zoom}
          />
        )}
        {hasNotes && (
          <ViewerToolbarButton
            isOn={wantsNotes}
            label={wantsNotes ? "Hide speaker notes" : "Show speaker notes"}
            onClick={() => {
              setWantsNotes(!wantsNotes);
            }}
          >
            <NoteIcon className="size-4" />
          </ViewerToolbarButton>
        )}
        {deck && controller && !isGlance && (
          <ViewerToolbarButton
            label="Play slideshow"
            onClick={() => {
              setSlideshowFrom(slideIndex);
            }}
          >
            <PlayIcon className="size-4" />
          </ViewerToolbarButton>
        )}
        <ViewerFindControl
          activeMatch={activeMatch}
          matchCount={matches.length}
          onNextMatch={() => {
            goToMatch(1);
          }}
          onPreviousMatch={() => {
            goToMatch(-1);
          }}
          onQueryChange={handleQueryChange}
          query={query}
        />
      </ViewerToolbar>

      <ViewerBody
        rail={
          <PptxSlideRail
            activeIndex={slideIndex}
            controller={controller}
            deck={deck}
            onSelect={goToSlide}
          />
        }
        railOpen={railOpen}
      >
        {/* The library's own toolbar and thumbnail rail are off: this viewer
            supplies both from Studio's chrome so every format matches.

            `height` becomes the min and max height of the slide workspace, and
            defaults to a `min(76vh, 780px)` clamp that leaves the bottom of the
            panel empty however tall the panel is. A percentage resolves against
            this element, which `inset-0` has already sized. */}
        <div className="absolute inset-0 flex flex-col">
          <div className="relative min-h-0 flex-1">
            {presentation ? (
              <ReactPptxViewer
                // The surface, and everything else the library's own stylesheet
                // insists on, is themed from `pptx-viewer.css` against this class:
                // that stylesheet sits outside any cascade layer, so a utility here
                // would never take.
                className="pptx-viewer size-full"
                // Studio owns the fit, so the library must not apply its own. Its
                // default `contain` resolves to `min(1, viewport / slideWidth)` and
                // is *multiplied* by the zoom handed in, so a fitted slide in a
                // panel narrower than the slide's natural width was scaled down
                // twice. The clamp at 1 is why it looked correct in a wide panel:
                // the second factor only bites once there is less room than the
                // slide wants.
                fitMode="none"
                height="100%"
                onLoad={(loaded) => {
                  setDeck({
                    slideAspectRatio:
                      loaded.document.size.widthEmu /
                      loaded.document.size.heightEmu,
                    slideCount: Math.max(loaded.document.slides.length, 1),
                    // The deck carries its slide size in EMUs, the OOXML unit.
                    slideWidth: loaded.document.size.widthEmu / EMU_PER_PIXEL,
                  });
                }}
                onReady={(ready) => {
                  setController(ready);
                  // A query typed while the deck was still parsing had no controller
                  // to run against, so it is searched once one exists, and again in
                  // each deck saved over it.
                  if (query !== "") {
                    const found = ready.search(query);
                    setMatches(found);
                    setActiveMatch((index) =>
                      Math.max(0, Math.min(index, found.length - 1)),
                    );
                  }
                }}
                onViewportReady={setViewport}
                // The library's own status overlay names what it is doing, which is
                // a beat of furniture between two decks rather than a sign of
                // progress: a parse is usually over inside a couple of frames, and
                // both the waits it covers -- opening a second deck, and a save
                // reloading the one on screen -- are things the reader just did.
                // This is the wait every other format shows: nothing at all, then a
                // spinner once it has gone on long enough to look broken without it.
                renderLoading={() => <FileLoading />}
                showThumbnails={false}
                showToolbar={false}
                source={presentation}
                viewportStyle={VIEWPORT_STYLE}
                zoom={zoom * 100}
              />
            ) : (
              <FileLoading />
            )}
          </div>
          {hasNotes && wantsNotes && (
            <SpeakerNotes
              notes={notesOf(presentation?.document.slides[slideIndex])}
              slideIndex={slideIndex}
            />
          )}
        </div>
      </ViewerBody>
      {slideshowFrom !== null && controller && deck && (
        <PptxSlideshow
          controller={controller}
          deck={deck}
          onClose={(index) => {
            setSlideshowFrom(null);
            goToSlide(index, "instant");
          }}
          startIndex={slideshowFrom}
        />
      )}
    </>
  );
}

function notesOf(slide: PresentationSlide | undefined) {
  return (slide?.notes ?? [])
    .map(({ text }) => text)
    .join("\n")
    .trim();
}

/** The notes of the slide on screen. As tall for a slide without any, so the slides don't move as they scroll by. */
function SpeakerNotes({
  notes,
  slideIndex,
}: {
  notes: string;
  slideIndex: number;
}) {
  return (
    <section
      aria-label="Speaker notes"
      className="h-28 shrink-0 overflow-y-auto border-t border-border/60 bg-card scroll-fade-y px-4 py-3 text-[13px] leading-normal whitespace-pre-wrap"
      key={slideIndex}
    >
      {notes || <span className="text-muted-foreground">No notes</span>}
    </section>
  );
}

/**
 * Slides stay live DOM/SVG surfaces rather than rasterized images, so each
 * thumbnail is a detached render the library paints into a host element we
 * provide and tears down through the returned cleanup.
 */
function PptxSlideRail({
  activeIndex,
  controller,
  deck,
  onSelect,
}: {
  activeIndex: number;
  controller: null | PptxViewerController;
  deck: Deck | null;
  onSelect: (index: number) => void;
}) {
  return (
    <div className="flex flex-col gap-2 p-3">
      {Array.from({ length: deck?.slideCount ?? 0 }, (_, index) => (
        <button
          className={cn(
            "flex flex-col items-center gap-1 rounded-md p-1",
            activeIndex === index ? "bg-accent" : "hover:bg-muted",
          )}
          key={index}
          onClick={() => {
            onSelect(index);
          }}
          type="button"
        >
          <PptxSlideThumbnail
            controller={controller}
            deck={deck}
            index={index}
          />
          <span className="text-[10px] text-muted-foreground tabular-nums">
            {index + 1}
          </span>
        </button>
      ))}
    </div>
  );
}

function PptxSlideThumbnail({
  controller,
  deck,
  index,
}: {
  controller: null | PptxViewerController;
  deck: Deck | null;
  index: number;
}) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!controller || !host || !controller.isReady()) {
      return;
    }
    let disposed = false;
    let cleanup: (() => void) | undefined;

    // Drawn at the host's width. The library's default is 144px, wider than
    // the host, which clips it to a cropped middle of the slide.
    void controller
      .renderThumbnail(index, host, { width: THUMBNAIL_WIDTH })
      .then(
        (dispose) => {
          if (disposed) {
            dispose();
          } else {
            cleanup = dispose;
          }
        },
        () => {
          // A slide that fails to render leaves an empty placeholder rather than
          // taking down the rail.
        },
      );

    return () => {
      disposed = true;
      cleanup?.();
    };
    // Drawn again for each deck, which the one controller goes on to show.
  }, [controller, deck, host, index]);

  return (
    <div
      className="overflow-hidden rounded-xs bg-white shadow-sm"
      ref={setHost}
      style={{ aspectRatio: deck?.slideAspectRatio, width: THUMBNAIL_WIDTH }}
    />
  );
}
