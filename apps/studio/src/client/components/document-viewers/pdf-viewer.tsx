import { PDFIUM_WASM_URL } from "@/client/lib/document-viewers";
import { keptByTab } from "@/client/lib/kept-by-tab";
import { cn } from "@/client/lib/utils";
import { ZOOM_LEVELS } from "@/client/lib/zoom-levels";
import { createPluginRegistration } from "@embedpdf/core";
import { EmbedPDF, useDocumentState } from "@embedpdf/core/react";
import {
  type PdfDestinationObject,
  type PdfDocumentObject,
  type PdfEngine,
  type PdfEngineError,
  PdfErrorCode,
  Rotation,
} from "@embedpdf/models";
import {
  DocumentManagerPluginPackage,
  useActiveDocument,
  useDocumentManagerCapability,
} from "@embedpdf/plugin-document-manager/react";
import {
  GlobalPointerProvider,
  InteractionManagerPluginPackage,
  PagePointerProvider,
} from "@embedpdf/plugin-interaction-manager/react";
import {
  RenderLayer,
  RenderPluginPackage,
} from "@embedpdf/plugin-render/react";
import {
  type PageLayout,
  Scroller,
  ScrollPluginPackage,
  useScroll,
  useScrollCapability,
} from "@embedpdf/plugin-scroll/react";
import {
  SearchLayer,
  SearchPluginPackage,
  useSearch,
} from "@embedpdf/plugin-search/react";
import {
  CopyToClipboard,
  SelectionLayer,
  SelectionPluginPackage,
  useSelectionCapability,
} from "@embedpdf/plugin-selection/react";
import {
  ThumbImg,
  type ThumbMeta,
  ThumbnailPluginPackage,
  ThumbnailsPane,
} from "@embedpdf/plugin-thumbnail/react";
import {
  TilingLayer,
  TilingPluginPackage,
} from "@embedpdf/plugin-tiling/react";
import {
  useViewportCapability,
  Viewport,
  ViewportPluginPackage,
} from "@embedpdf/plugin-viewport/react";
import {
  useZoom,
  useZoomCapability,
  type ZoomLevel,
  ZoomMode,
  ZoomPluginPackage,
} from "@embedpdf/plugin-zoom/react";
import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import { FileLoading } from "../file-loading";
import { Tabs, TabsList, TabsTrigger } from "../ui/tabs";
import { useAskSelection } from "./ask-selection-context";
import { type KeptPlaces, useKeptPlace } from "./kept-place";
import { PdfContents, usePdfContents } from "./pdf-contents";
import { placeOnPage } from "./pdf-destination";
import { PdfLinkLayer } from "./pdf-links";
import { useCopyShortcut } from "./use-copy-shortcut";
import { PdfOpenError, ViewerPasswordContext } from "./viewer-error";
import { ViewerBody, ViewerFallbackCard } from "./viewer-surface";
import {
  ViewerFindControl,
  ViewerPageControl,
  ViewerRailToggle,
  ViewerToolbar,
  ViewerToolbarSpacer,
  ViewerZoomControl,
} from "./viewer-toolbar";

const ignore = () => {
  // Nothing to do; see the call sites.
};

// Applied to the two bitmap layers so neither takes a pointer nor offers itself
// to the browser's drag machinery. `WebkitUserDrag` is the part Chromium
// actually honors for an `<img>`; `pointerEvents` keeps hit-testing on the
// wrapper that owns selection.
const NON_INTERACTIVE_LAYER = {
  pointerEvents: "none",
  WebkitUserDrag: "none",
} as const;

const PAGE_GAP = 16;
const THUMBNAIL_WIDTH = 104;
const THUMBNAIL_GAP = 10;
const THUMBNAIL_PADDING = 6;
const THUMBNAIL_LABEL_HEIGHT = 18;
// Debounced because `searchAllPages` walks the whole document, which is
// noticeable on a large PDF and would otherwise run on every keystroke.
const SEARCH_DEBOUNCE_MS = 250;

/**
 * The engine compiles pdfium and spawns its worker, so it is created once for
 * the renderer rather than per mounted viewer. Opening a second PDF reuses it.
 */
let enginePromise: null | Promise<PdfEngine> = null;

/**
 * The passwords that opened a locked PDF, by its address, so going back to
 * one does not ask again. In memory only: they are gone when the window is.
 */
const openedPasswords = new Map<string, string>();

// Created once at module scope: the registrations are configuration, not state,
// and rebuilding them per mount would reset the plugin tree on every render.
const PLUGINS = [
  createPluginRegistration(DocumentManagerPluginPackage),
  createPluginRegistration(ViewportPluginPackage, { viewportGap: PAGE_GAP }),
  createPluginRegistration(ScrollPluginPackage, {
    defaultBufferSize: 2,
    defaultPageGap: PAGE_GAP,
  }),
  // Both off by default, which shows a filled form with its fields blank, and
  // a page without the highlights, notes and signatures put on it.
  createPluginRegistration(RenderPluginPackage, {
    withAnnotations: true,
    withForms: true,
  }),
  // Tiles keep memory bounded at high zoom: only the visible region of a page
  // is rasterized, instead of one bitmap the size of the whole scaled page.
  createPluginRegistration(TilingPluginPackage, {
    extraRings: 0,
    overlapPx: 2.5,
    tileSize: 768,
  }),
  createPluginRegistration(InteractionManagerPluginPackage),
  createPluginRegistration(SelectionPluginPackage, {
    marquee: { enabled: false },
  }),
  createPluginRegistration(SearchPluginPackage, { showAllResults: true }),
  createPluginRegistration(ThumbnailPluginPackage, {
    autoScroll: true,
    buffer: 3,
    gap: THUMBNAIL_GAP,
    imagePadding: THUMBNAIL_PADDING,
    labelHeight: THUMBNAIL_LABEL_HEIGHT,
    paddingY: 12,
    scrollBehavior: "auto",
    width: THUMBNAIL_WIDTH,
  }),
  createPluginRegistration(ZoomPluginPackage, {
    defaultZoomLevel: ZoomMode.FitWidth,
    maxZoom: ZOOM_LEVELS.at(-1),
    minZoom: ZOOM_LEVELS[0],
  }),
];

/**
 * The views PDF viewers left as they went, for the next viewer in the same
 * place to keep on screen until its own first page is drawn: a step from one
 * PDF to the next mounts the next viewer in the commit that takes the last
 * one down, which otherwise shows an empty pane and then white pages before
 * the next document is there. A view's page bitmaps are loaded images, which
 * keep their pixels taken out of the page and put back. Matched to the next
 * viewer by where it was on screen, since a step can also replace a small
 * preview of the same file elsewhere, and gone once the task that left it is
 * over without a viewer taking it.
 */
const leftViews = new Set<{
  /** Where its viewer was on screen. */
  place: DOMRect;
  root: HTMLElement;
  /** Where each of its scrollers was, which a node taken out of the page forgets. */
  scrolls: number[];
}>();

/** Marks the element the viewer scrolls its document in. */
const FILE_SCROLLER_ATTRIBUTE = "data-file-scroller";

/** How long a viewer keeps the last one's view if its own first page never draws. */
const HOLD_LIMIT_MS = 1000;

function scrollersIn(root: HTMLElement) {
  return [
    ...root.querySelectorAll<HTMLElement>(`[${FILE_SCROLLER_ATTRIBUTE}]`),
  ];
}

function isSamePlace(a: DOMRect, b: DOMRect) {
  return (
    Math.abs(a.x - b.x) <= 1 &&
    Math.abs(a.y - b.y) <= 1 &&
    Math.abs(a.width - b.width) <= 1 &&
    Math.abs(a.height - b.height) <= 1
  );
}

/**
 * Keeps the view the last PDF viewer in this place left over this one's until
 * this one has a page to show, and leaves this one's (or the one it is still
 * keeping) for the next. `rootRef` is this viewer's own box, `holdRef` a layer
 * over it. Returns what lets the view go early, for a viewer with something
 * other than a page to show.
 */
function useHeldView(
  rootRef: RefObject<HTMLDivElement | null>,
  holdRef: RefObject<HTMLDivElement | null>,
) {
  const releaseRef = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    const root = rootRef.current;
    const hold = holdRef.current;
    if (!root || !hold) {
      return;
    }
    const place = root.getBoundingClientRect();
    const taken = [...leftViews].find((left) => isSamePlace(left.place, place));
    if (taken) {
      leftViews.delete(taken);
    }
    let holding = false;
    let limit: ReturnType<typeof setTimeout> | undefined;
    const release = () => {
      holding = false;
      clearTimeout(limit);
      hold.replaceChildren();
      root.removeEventListener("load", onLoad, true);
    };
    // A page of this viewer's own, not one of the kept view's finishing.
    const onLoad = (event: Event) => {
      if (
        event.target instanceof HTMLImageElement &&
        !hold.contains(event.target)
      ) {
        event.target.decode().then(release, release);
      }
    };
    if (taken) {
      holding = true;
      releaseRef.current = release;
      hold.append(taken.root);
      scrollersIn(taken.root).forEach((scroller, index) => {
        scroller.scrollTop = taken.scrolls[index] ?? 0;
      });
      root.addEventListener("load", onLoad, true);
      limit = setTimeout(release, HOLD_LIMIT_MS);
    }
    return () => {
      // What is on screen goes on to the next viewer: the view still kept,
      // when this one never drew its own.
      const shown = holding ? taken?.root : root;
      releaseRef.current = undefined;
      root.removeEventListener("load", onLoad, true);
      clearTimeout(limit);
      if (!shown) {
        return;
      }
      const left = {
        place: root.getBoundingClientRect(),
        root: shown,
        scrolls: scrollersIn(shown).map((scroller) => scroller.scrollTop),
      };
      leftViews.add(left);
      setTimeout(() => {
        leftViews.delete(left);
      });
    };
  }, [holdRef, rootRef]);
  return () => releaseRef.current?.();
}

export function PdfViewer({
  atPage,
  url,
}: {
  /** The page to open at, counted from 1. */
  atPage?: number;
  filename: string;
  url: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const holdRef = useRef<HTMLDivElement>(null);
  const releaseHeldView = useHeldView(rootRef, holdRef);
  return (
    // The same box as the viewer's own content area, so a view left here
    // lays out the same in the next viewer's layer.
    <div className="relative flex min-h-0 flex-1 flex-col" ref={rootRef}>
      <PdfEngineView
        onLocked={releaseHeldView}
        url={url}
        {...(atPage === undefined ? {} : { atPage })}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-10 flex flex-col empty:hidden"
        ref={holdRef}
      />
    </div>
  );
}

function PdfEngineView({
  atPage,
  onLocked,
  url,
}: {
  atPage?: number;
  /** The document asks for a password, so no page is coming yet. */
  onLocked: () => void;
  url: string;
}) {
  const [engine, setEngine] = useState<null | PdfEngine>(null);
  const [engineError, setEngineError] = useState<Error | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadEngine().then(
      (loaded) => {
        if (!cancelled) {
          setEngine(loaded);
        }
      },
      (error: unknown) => {
        if (!cancelled) {
          setEngineError(
            error instanceof Error ? error : new Error(String(error)),
          );
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  // Thrown rather than rendered so it reaches the surface's `CatchBoundary`,
  // which owns the "preview unavailable" card for every viewer.
  if (engineError) {
    throw engineError;
  }

  if (!engine) {
    return <FileLoading />;
  }

  return (
    <EmbedPDF engine={engine} plugins={PLUGINS}>
      <PdfDocument
        engine={engine}
        onLocked={onLocked}
        url={url}
        {...(atPage === undefined ? {} : { atPage })}
      />
    </EmbedPDF>
  );
}

function loadEngine() {
  enginePromise ??= import("@embedpdf/engines/pdfium-worker-engine").then(
    ({ createPdfiumEngine }) => createPdfiumEngine(PDFIUM_WASM_URL, {}),
  );
  // A failed start is not kept: caching the rejection would leave every later
  // PDF showing the error card for the rest of the session, which defeats the
  // surface's recovery-on-next-file behavior.
  const pending = enginePromise;
  pending.catch(() => {
    if (enginePromise === pending) {
      enginePromise = null;
    }
  });
  return pending;
}

function PdfDocument({
  atPage,
  engine,
  onLocked,
  url,
}: {
  atPage?: number;
  engine: PdfEngine;
  onLocked: () => void;
  url: string;
}) {
  const { provides: documentManager } = useDocumentManagerCapability();
  const { activeDocument, activeDocumentId } = useActiveDocument();
  const placeInFile = usePlaceInFile(activeDocumentId, url, atPage);
  const leavePlace = useEffectEvent((documentId: string) => {
    placeInFile.leave(documentId);
  });
  // Keyed by URL so opening a different file clears the previous failure
  // without a synchronous reset inside the effect.
  const [failure, setFailure] = useState<null | {
    attempt: number;
    error: PdfEngineError;
    url: string;
  }>(null);
  const loadFailure = failure?.url === url ? failure : null;
  const isLocked = loadFailure?.error.reason.code === PdfErrorCode.Password;
  // Counted, so the same password typed again is tried again.
  const [typed, setTyped] = useState<null | {
    attempt: number;
    password: string;
    url: string;
  }>(null);
  const attempt = typed?.url === url ? typed.attempt : 0;
  const password =
    typed?.url === url ? typed.password : openedPasswords.get(url);
  // A file written, renamed or moved comes back at a new address, with the
  // password it had.
  const lastPassword = useRef<string>(undefined);

  useEffect(() => {
    if (!documentManager) {
      return;
    }

    const previousIds = documentManager
      .getOpenDocuments()
      .map((document) => document.id);
    const handleError = (error: PdfEngineError) => {
      if (!unmounted) {
        setFailure({ attempt, error, url });
      }
    };
    const tried = password ?? lastPassword.current;
    let openedId: string | undefined;
    let unmounted = false;

    documentManager
      .openDocumentUrl({
        // "auto" streams the document with range requests, which the file
        // channel answers. Blob URLs cannot be ranged.
        mode: url.startsWith("blob:") ? "full-fetch" : "auto",
        url,
        ...(tried === undefined ? {} : { password: tried }),
      })
      .wait((response) => {
        response.task.wait((opened) => {
          openedId = opened.id;
          if (tried !== undefined) {
            openedPasswords.set(url, tried);
            lastPassword.current = tried;
          }
          for (const id of previousIds) {
            // Best effort: a document that fails to close is already
            // unreachable, and surfacing it would replace a rendered PDF with
            // an error card.
            documentManager.closeDocument(id).wait(ignore, ignore);
          }
          if (unmounted) {
            documentManager.closeDocument(opened.id).wait(ignore, ignore);
          }
        }, handleError);
      }, handleError);

    // The engine is shared across the renderer's lifetime, so a document left
    // open after the panel closes holds its pdfium memory indefinitely.
    return () => {
      unmounted = true;
      if (openedId !== undefined) {
        const closing = openedId;
        leavePlace(closing);
        // Once this commit's effects have run: a page drawn in it asks the
        // document for its picture, which throws for one that is closed.
        queueMicrotask(() => {
          documentManager.closeDocument(closing).wait(ignore, ignore);
        });
      }
    };
  }, [attempt, documentManager, password, url]);

  useLayoutEffect(() => {
    if (isLocked) {
      onLocked();
    }
  }, [isLocked, onLocked]);

  if (isLocked && activeDocument?.status !== "loaded") {
    const { code, message } = loadFailure.error.reason;
    return (
      <ViewerPasswordContext
        value={{
          isChecking: loadFailure.attempt !== attempt,
          isWrong: loadFailure.attempt === attempt && attempt > 0,
          onSubmit: (submitted) => {
            setTyped({ attempt: attempt + 1, password: submitted, url });
          },
        }}
      >
        <ViewerFallbackCard error={pdfOpenError(code, message)} />
      </ViewerPasswordContext>
    );
  }
  if (loadFailure && !isLocked) {
    const { code, message } = loadFailure.error.reason;
    throw pdfOpenError(code, message);
  }
  // The document's own state can say it is locked a moment before the task
  // that opened it does.
  if (
    activeDocument?.status === "error" &&
    activeDocument.errorCode !== PdfErrorCode.Password
  ) {
    throw pdfOpenError(
      activeDocument.errorCode,
      activeDocument.errorDetails ?? activeDocument.error,
    );
  }

  if (
    !activeDocumentId ||
    activeDocument?.status !== "loaded" ||
    !activeDocument.document
  ) {
    return <FileLoading />;
  }

  return (
    <PdfDocumentView
      document={activeDocument.document}
      documentId={activeDocumentId}
      engine={engine}
    />
  );
}

/**
 * Where a document stood as it closed: its zoom, and how far the top left of
 * the view was from the top left of `page`, in the page's own units. `atPage`
 * is the page last asked for by then.
 */
interface PdfPlace {
  atPage: number | undefined;
  page: number;
  x: number;
  y: number;
  zoomLevel: ZoomLevel;
}

const pdfPlaces = keptByTab<KeptPlaces<PdfPlace>>();

const PAGE_CORNER = { origin: { x: 0, y: 0 }, size: { height: 0, width: 0 } };

/**
 * Scrolls to the page asked for once the document is laid out, and again
 * when another page is asked for while it is open. A document opened again,
 * its file written, renamed or moved or its tab drawn afresh, goes on at the
 * zoom and the place the last one was left at instead, unless another page
 * was asked for meanwhile.
 */
function usePlaceInFile(
  activeDocumentId: null | string,
  url: string,
  atPage: number | undefined,
) {
  const { provides: scroll } = useScrollCapability();
  const { provides: viewport } = useViewportCapability();
  const { provides: zoom } = useZoomCapability();
  const [laidOutId, setLaidOutId] = useState<null | string>(null);
  const { keep, kept } = useKeptPlace(pdfPlaces, url);
  /** Where the last document stood, until this one is there. */
  const left = useRef(kept);
  /** The document that is where it was asked to be. */
  const placedId = useRef<null | string>(null);
  /** The document on its way to `place`, or to the page asked for: its viewport still reads as where it was. */
  const going = useRef<null | { documentId: string; place: null | PdfPlace }>(
    null,
  );

  useEffect(
    () =>
      scroll?.onLayoutReady(({ documentId }) => {
        if (left.current && placedId.current !== documentId) {
          zoom?.forDocument(documentId).requestZoom(left.current.zoomLevel);
        }
        setLaidOutId(documentId);
      }),
    [scroll, zoom],
  );
  // Once the pages are drawn at the zoom asked for above.
  useEffect(() => {
    if (!scroll || !viewport || !zoom || !laidOutId) {
      return;
    }
    // The last document to be laid out has closed, and the next is on its way.
    if (laidOutId !== activeDocumentId) {
      return;
    }
    const pages = scroll.forDocument(laidOutId);
    const place = left.current;
    left.current = null;
    placedId.current = laidOutId;
    if (place && (atPage === undefined || atPage === place.atPage)) {
      const scale = zoom.forDocument(laidOutId).getState().currentZoomLevel;
      const corner = pages.getRectPositionForPage(
        Math.min(place.page, pages.getTotalPages()) - 1,
        PAGE_CORNER,
        scale,
        0,
      );
      if (corner) {
        viewport.forDocument(laidOutId).scrollTo({
          behavior: "instant",
          x: corner.origin.x + place.x * scale,
          y: corner.origin.y + place.y * scale,
        });
      }
    } else if (atPage !== undefined) {
      pages.scrollToPage({
        behavior: "instant",
        pageNumber: Math.min(atPage, pages.getTotalPages()),
      });
    } else {
      going.current = null;
      return;
    }
    going.current = { documentId: laidOutId, place };
    // The library scrolls on the next frame, and hears of it on the one after.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        going.current = null;
      });
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [scroll, viewport, zoom, laidOutId, activeDocumentId, atPage]);

  return {
    /** Notes where a document stands as it is about to close. */
    leave: (documentId: string) => {
      if (!scroll || !viewport || !zoom || placedId.current !== documentId) {
        return;
      }
      if (going.current?.documentId === documentId) {
        left.current = going.current.place;
        return;
      }
      const pages = scroll.forDocument(documentId);
      const { currentZoomLevel: scale, zoomLevel } = zoom
        .forDocument(documentId)
        .getState();
      const { scrollLeft, scrollTop } = viewport
        .forDocument(documentId)
        .getMetrics();
      const page = pages.getMetrics().visiblePages[0] ?? 1;
      const corner = pages.getRectPositionForPage(
        page - 1,
        PAGE_CORNER,
        scale,
        0,
      );
      left.current = corner && {
        atPage,
        page,
        x: (scrollLeft - corner.origin.x) / scale,
        y: (scrollTop - corner.origin.y) / scale,
        zoomLevel,
      };
      if (left.current) {
        keep(left.current);
      }
    },
  };
}

function PdfDocumentView({
  document,
  documentId,
  engine,
}: {
  document: PdfDocumentObject;
  documentId: string;
  engine: PdfEngine;
}) {
  const [railOpen, setRailOpen] = useState(false);
  const [railShows, setRailShows] = useState<"contents" | "thumbnails">(
    "thumbnails",
  );
  const [railWasOpened, setRailWasOpened] = useState(false);
  const contents = usePdfContents({
    document,
    engine,
    isWanted: railWasOpened,
  });
  const [pageArea, setPageArea] = useState<HTMLDivElement | null>(null);
  const { provides: scroll, state: scrollState } = useScroll(documentId);
  const { provides: zoom, state: zoomState } = useZoom(documentId);
  const { provides: search, state: searchState } = useSearch(documentId);
  const { provides: selection } = useSelectionCapability();
  const [query, setQuery] = useState("");
  const askSelection = useAskSelection();

  // A finished selection offers itself to Instrument. The highlight is
  // pdfium's, drawn over a bitmap, so the button stands where the drag was let
  // go, held to the page under it so it scrolls with the page, and the page
  // number comes from the selection.
  useEffect(() => {
    if (!selection || !askSelection || !pageArea) {
      return;
    }
    const scope = selection.forDocument(documentId);
    let point: { element: HTMLElement; x: number; y: number } = {
      element: pageArea,
      x: 0,
      y: 0,
    };
    const onUp = (event: PointerEvent) => {
      const element =
        event.target instanceof HTMLElement ? event.target : pageArea;
      const box = element.getBoundingClientRect();
      point = {
        element,
        x: event.clientX - box.left,
        y: event.clientY - box.top,
      };
    };
    pageArea.addEventListener("pointerup", onUp, true);
    const offBegin = scope.onBeginSelection(() => {
      askSelection.present(null);
    });
    const offChange = scope.onSelectionChange((range) => {
      if (!range) {
        askSelection.present(null);
      }
    });
    const offEnd = scope.onEndSelection(() => {
      const pages = scope.getBoundingRects().map(({ page }) => page + 1);
      if (pages.length === 0) {
        return;
      }
      const first = Math.min(...pages);
      const last = Math.max(...pages);
      const at = point;
      askSelection.present({
        location: first === last ? `page ${first}` : `pages ${first}-${last}`,
        quote: scope
          .getSelectedText()
          .toPromise()
          .then((parts) => parts.join("\n")),
        reference: {
          contextElement: at.element,
          getBoundingClientRect: () => {
            const box = at.element.getBoundingClientRect();
            return new DOMRect(box.left + at.x, box.top + at.y - 4, 0, 0);
          },
        },
      });
    });
    return () => {
      pageArea.removeEventListener("pointerup", onUp, true);
      offBegin();
      offChange();
      offEnd();
      askSelection.present(null);
    };
  }, [askSelection, documentId, pageArea, selection]);

  // This is the only way a selection leaves the page. Right-click cannot help:
  // the highlight belongs to pdfium, so `document.getSelection` is empty and
  // Chromium's menu offers no Copy however much of the page is selected. The
  // viewer keeps that native menu anyway, because replacing it with our own
  // would swap Look Up and the rest for file actions that read as though they
  // applied to the highlighted text.
  useCopyShortcut({
    container: pageArea,
    onCopy: () => {
      if (!selection) {
        return false;
      }
      const scope = selection.forDocument(documentId);
      // An empty selection copies an empty string, which would wipe the
      // clipboard rather than leave it alone.
      if (scope.getBoundingRects().length === 0) {
        return false;
      }
      scope.copyToClipboard();
      return true;
    },
  });

  // The search session has to be open before results can be requested, and it
  // is torn down with the document so a reopened file starts clean.
  useEffect(() => {
    search?.startSearch();
    return () => {
      search?.stopSearch();
    };
  }, [search]);

  // Debounced because `searchAllPages` walks every page, which is noticeable
  // on a large document and would otherwise run on each keystroke. Restarting
  // the session on an emptied query is what clears the existing highlights.
  useEffect(() => {
    if (!search) {
      return;
    }
    if (query === "") {
      search.stopSearch();
      search.startSearch();
      return;
    }
    const timer = setTimeout(() => {
      search.searchAllPages(query);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [query, search]);

  // The search plugin only marks which match is current; nothing in embedpdf
  // scrolls to it. Centering on the match's first rect brings its page into
  // view on the first hit of a search and on each next or previous match.
  useEffect(() => {
    if (!search || !scroll) {
      return;
    }
    return search.onActiveResultChange((index) => {
      const result = search.getState().results[index];
      const rect = result?.rects[0];
      if (!result || !rect) {
        return;
      }
      scroll.scrollToPage({
        alignX: 50,
        alignY: 50,
        behavior: "instant",
        pageCoordinates: {
          x: rect.origin.x + rect.size.width / 2,
          y: rect.origin.y + rect.size.height / 2,
        },
        pageNumber: result.pageIndex + 1,
      });
    });
  }, [scroll, search]);

  // The plugin scrolls to hold the middle of the view on the next frame,
  // whether or not React has resized the pages by then, and a frame with only
  // one of the two shows another part of the document.
  const zoomTo = (level: number | ZoomMode) => {
    flushSync(() => {
      zoom?.requestZoom(level);
    });
  };

  const goTo = (destination: PdfDestinationObject) => {
    const page = document.pages[destination.pageIndex];
    if (!page) {
      return;
    }
    const place = placeOnPage(destination, page);
    scroll?.scrollToPage({
      behavior: "instant",
      pageNumber: destination.pageIndex + 1,
      ...(place ? { pageCoordinates: place } : {}),
    });
  };

  return (
    <>
      <ViewerToolbar>
        <ViewerRailToggle
          onToggle={() => {
            setRailOpen((open) => !open);
            setRailWasOpened(true);
          }}
          open={railOpen}
          shows={railShows}
        />
        <ViewerPageControl
          count={scrollState.totalPages}
          onPageChange={(page) => {
            scroll?.scrollToPage({ pageNumber: page });
          }}
          page={scrollState.currentPage}
        />
        <ViewerToolbarSpacer />
        <ViewerZoomControl
          // `zoomLevel` is the level that was asked for and `currentZoomLevel`
          // the factor it resolved to, so fit-width is only visible in the
          // former. Without it the menu ticks whichever fixed percentage the
          // fitted factor happens to coincide with, and never fit-width, even
          // though fit is the mode PDFs open in.
          isFit={zoomState.zoomLevel === ZoomMode.FitWidth}
          onFit={() => {
            zoomTo(ZoomMode.FitWidth);
          }}
          onZoomChange={zoomTo}
          zoom={zoomState.currentZoomLevel}
        />
        <ViewerFindControl
          activeMatch={searchState.activeResultIndex}
          matchCount={searchState.total}
          onNextMatch={() => {
            search?.nextResult();
          }}
          onPreviousMatch={() => {
            search?.previousResult();
          }}
          onQueryChange={setQuery}
          query={query}
        />
      </ViewerToolbar>

      <ViewerBody
        isRailWide={contents.length > 0}
        rail={
          contents.length > 0 ? (
            <Tabs
              className="h-full gap-0"
              onValueChange={(value) => {
                setRailShows(value === "contents" ? "contents" : "thumbnails");
              }}
              value={railShows}
            >
              <div className="p-1.5">
                <TabsList className="h-7 w-full">
                  <TabsTrigger className="text-xs" value="thumbnails">
                    Thumbnails
                  </TabsTrigger>
                  <TabsTrigger className="text-xs" value="contents">
                    Contents
                  </TabsTrigger>
                </TabsList>
              </div>
              <div className="min-h-0 flex-1">
                {railShows === "contents" ? (
                  <PdfContents
                    currentPage={scrollState.currentPage}
                    entries={contents}
                    onGoTo={goTo}
                  />
                ) : (
                  <PdfThumbnailRail documentId={documentId} />
                )}
              </div>
            </Tabs>
          ) : (
            <PdfThumbnailRail documentId={documentId} />
          )
        }
        railOpen={railOpen}
      >
        {/* Performs the clipboard write the selection plugin asks for. */}
        <CopyToClipboard />
        {/* Focusable so the copy shortcut can tell which mounted viewer the
            keystroke belongs to, and focused explicitly rather than by the
            browser's own click-to-focus, which the page's pointer handlers
            suppress.

            The right button is stopped before it descends: the selection
            plugin clears on any pointer press whatever the button, so
            right-clicking a highlight to reach for Copy was wiping the very
            thing being copied.

            Nothing here is selectable text -- a page is a bitmap and its
            selection belongs to pdfium -- so a drag would otherwise start a
            second, native selection over the layer elements underneath. It
            captures no text, but the browser still paints a selection box over
            whichever page bitmap it spans, which reads as a grey rectangle
            sitting over part of the page, and grey rather than blue whenever
            the window is not front-most. */}
        <div
          className="absolute inset-0 outline-none select-none"
          onPointerDownCapture={(event) => {
            // The viewport is what scrolls, so it takes the focus: Space,
            // Shift+Space, the page keys and the arrows scroll the focused
            // element and its ancestors, never what sits inside it.
            (
              event.currentTarget.querySelector<HTMLElement>(
                `[${FILE_SCROLLER_ATTRIBUTE}]`,
              ) ?? event.currentTarget
            ).focus({ preventScroll: true });
            if (event.button === 2) {
              event.stopPropagation();
            }
          }}
          ref={setPageArea}
          tabIndex={-1}
        >
          <GlobalPointerProvider documentId={documentId}>
            <Viewport
              className="absolute inset-0 bg-muted/40 outline-none"
              data-file-scroller
              documentId={documentId}
              tabIndex={-1}
            >
              <Scroller
                documentId={documentId}
                renderPage={(page) => (
                  <PdfPage
                    document={document}
                    documentId={documentId}
                    engine={engine}
                    onGoTo={goTo}
                    page={page}
                  />
                )}
              />
            </Viewport>
          </GlobalPointerProvider>
        </div>
      </ViewerBody>
    </>
  );
}

function pdfOpenError(code: PdfErrorCode | undefined, details: unknown) {
  return new PdfOpenError({
    code,
    details,
    reason:
      code === PdfErrorCode.Password
        ? "password"
        : code === PdfErrorCode.WrongFormat
          ? "format"
          : "other",
  });
}

function PdfPage({
  document,
  documentId,
  engine,
  onGoTo,
  page,
}: {
  document: PdfDocumentObject;
  documentId: string;
  engine: PdfEngine;
  onGoTo: (destination: PdfDestinationObject) => void;
  page: PageLayout;
}) {
  const documentScale = useDocumentState(documentId)?.scale ?? 1;
  const rotation = document.pages[page.pageIndex]?.rotation ?? Rotation.Degree0;
  return (
    <div
      className="relative bg-white shadow-sm"
      style={{ height: page.rotatedHeight, width: page.rotatedWidth }}
    >
      <PagePointerProvider
        documentId={documentId}
        pageIndex={page.pageIndex}
        scale={documentScale}
        style={{
          height: page.height,
          position: "absolute",
          transform: pageTurn(rotation, page),
          transformOrigin: "0 0",
          width: page.width,
        }}
      >
        {/* A full-page bitmap paints first, then tiles refine the visible
            region; both are needed or high zoom shows blank until tiles land.

            Both render an `<img>`, which the browser makes draggable. Left
            alone, a drag starting anywhere but exactly on a glyph tears the
            page bitmap out as a drag image rather than selecting text, so
            selection looks broken to anyone who misses on the first attempt.
            Neither layer needs to see a pointer: selection is driven by the
            pointer provider wrapping them. */}
        <RenderLayer
          documentId={documentId}
          pageIndex={page.pageIndex}
          style={NON_INTERACTIVE_LAYER}
        />
        <TilingLayer
          documentId={documentId}
          pageIndex={page.pageIndex}
          style={NON_INTERACTIVE_LAYER}
        />
        <SearchLayer documentId={documentId} pageIndex={page.pageIndex} />
        <SelectionLayer documentId={documentId} pageIndex={page.pageIndex} />
        <PdfLinkLayer
          document={document}
          engine={engine}
          onGoTo={onGoTo}
          pageIndex={page.pageIndex}
          scale={documentScale}
        />
      </PagePointerProvider>
    </div>
  );
}

/**
 * Turns a page the way its PDF says it is read, as a scan or a wide table
 * often is. Its layers are all laid out unturned, inside this.
 */
function pageTurn(
  rotation: Rotation,
  { height, width }: { height: number; width: number },
) {
  switch (rotation) {
    case Rotation.Degree90: {
      return `translate(${height}px, 0) rotate(90deg)`;
    }
    case Rotation.Degree180: {
      return `translate(${width}px, ${height}px) rotate(180deg)`;
    }
    case Rotation.Degree270: {
      return `translate(0, ${width}px) rotate(270deg)`;
    }
    default: {
      return undefined;
    }
  }
}

function PdfThumbnailRail({ documentId }: { documentId: string }) {
  const { provides: scroll, state } = useScroll(documentId);

  return (
    <ThumbnailsPane className="h-full" documentId={documentId}>
      {(meta: ThumbMeta) => (
        <button
          className={cn(
            "absolute left-1/2 flex -translate-x-1/2 flex-col items-center gap-1 rounded-md p-1",
            state.currentPage === meta.pageIndex + 1
              ? "bg-accent"
              : "hover:bg-muted",
          )}
          key={meta.pageIndex}
          onClick={() => {
            scroll?.scrollToPage({ pageNumber: meta.pageIndex + 1 });
          }}
          style={{ height: meta.wrapperHeight, top: meta.top }}
          type="button"
        >
          <ThumbImg
            className="rounded-xs bg-white shadow-sm"
            documentId={documentId}
            meta={meta}
          />
          <span className="text-[10px] text-muted-foreground tabular-nums">
            {meta.pageIndex + 1}
          </span>
        </button>
      )}
    </ThumbnailsPane>
  );
}
