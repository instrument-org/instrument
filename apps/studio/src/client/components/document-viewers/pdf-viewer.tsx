import { keptByTab } from "@/client/lib/kept-by-tab";
import {
  SCREEN_SCROLL_EVENT,
  SCREEN_SCROLL_SHARE,
} from "@/client/lib/screen-scroll";
import { cn, commandKeyHeld } from "@/client/lib/utils";
import { ZOOM_LEVELS } from "@/client/lib/zoom-levels";
import { interactionPlugin } from "@embedpdf/react/interaction";
import { linkPlugin } from "@embedpdf/react/link";
import { outlinePlugin } from "@embedpdf/react/outline";
import { RenderLayer, renderPlugin } from "@embedpdf/react/render";
import {
  createCapabilityToken,
  DocumentScope,
  PluginError,
  useDocuments,
  useKernel,
  Viewer,
} from "@embedpdf/react/runtime";
import {
  SearchLayer,
  searchPlugin,
  useSearch,
  useSearchState,
} from "@embedpdf/react/search";
import {
  SelectionClipboard,
  SelectionLayer,
  selectionPlugin,
  useSelection,
  useSelectionEvent,
} from "@embedpdf/react/selection";
import {
  Scrollbar,
  Stage,
  type StageCapability,
  stagePlugin,
  StageToken,
  useStage as usePdfStage,
  useStageState,
} from "@embedpdf/react/stage";
import {
  type KeyboardEvent,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { FileLoading } from "../file-loading";
import { Tabs, TabsList, TabsTrigger } from "../ui/tabs";
import { useAskSelection } from "./ask-selection-context";
import { bytesVersion } from "./bytes-version";
import { type KeptPlaces, useKeptPlace } from "./kept-place";
import { PdfContents, usePdfHasContents } from "./pdf-contents";
import { pdfEngine } from "./pdf-engine";
import { PdfLinkLayer } from "./pdf-links";
import { useHeldView } from "./use-held-view";
import { useZoomGlide } from "./use-zoom-glide";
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

const PAGE_GAP = 16;
const THUMBNAIL_WIDTH = 104;
const THUMBNAIL_GAP = 6;
const THUMBNAIL_FRAME = { bottom: 20, left: 6, right: 6, top: 6 };
// Debounced because a search walks the whole document, which is noticeable on
// a large PDF and would otherwise restart on every keystroke.
const SEARCH_DEBOUNCE_MS = 250;

/** The thumbnails' own view of the document, beside the pages'. */
const ThumbnailStageToken =
  createCapabilityToken<StageCapability>("stage-thumbnails");

/**
 * The passwords that opened a locked PDF, by its address, so going back to
 * one does not ask again. In memory only: they are gone when the window is.
 */
const openedPasswords = new Map<string, string>();

// Created once at module scope: a viewer reads its plugins as it mounts.
const PLUGINS = [
  stagePlugin({
    gap: PAGE_GAP,
    maxZoom: ZOOM_LEVELS.at(-1),
    minZoom: ZOOM_LEVELS[0],
    padding: PAGE_GAP,
    responsive: [],
    viewUnitsPerPoint: 1,
    zoom: { mode: "fit-width" },
  }),
  stagePlugin({
    gap: { px: THUMBNAIL_GAP },
    id: "stage-thumbnails",
    interaction: false,
    padding: 6,
    pageFrame: THUMBNAIL_FRAME,
    responsive: [],
    token: ThumbnailStageToken,
    zoom: { pageWidth: THUMBNAIL_WIDTH },
    zoomGestures: false,
  }),
  renderPlugin(),
  interactionPlugin(),
  selectionPlugin(),
  searchPlugin({ reveal: { align: { x: 0.5, y: 0.5 }, behavior: "instant" } }),
  linkPlugin(),
  outlinePlugin(),
];

const PAGE_LOOK = {
  shadow: "0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)",
};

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
      <Viewer
        engine={pdfEngine}
        fallback={<FileLoading />}
        page={PAGE_LOOK}
        plugins={PLUGINS}
        renderError={(error) => <Rethrow error={error} />}
      >
        <PdfDocument
          onLocked={releaseHeldView}
          url={url}
          {...(atPage === undefined ? {} : { atPage })}
        />
      </Viewer>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-10 flex flex-col empty:hidden"
        ref={holdRef}
      />
    </div>
  );
}

// Thrown rather than drawn so it reaches the surface's `CatchBoundary`, which
// owns the "preview unavailable" card for every viewer.
function Rethrow({ error }: { error: unknown }): never {
  throw error;
}

/** Where each tab's visits left a PDF. */
const pdfPlaces =
  keptByTab<KeptPlaces<ReturnType<StageCapability["getViewpoint"]>>>();

/**
 * Opens the file at `url`, and again at each new address it comes at, having
 * been written, renamed or moved. The document on screen stays until the next
 * is ready, which goes on at its place and zoom.
 */
function PdfDocument({
  atPage,
  onLocked,
  url,
}: {
  atPage?: number;
  /** The document asks for a password, so no page is coming yet. */
  onLocked: () => void;
  url: string;
}) {
  const documents = useDocuments();
  const kernel = useKernel();
  const [shownId, setShownId] = useState<null | string>(null);
  const [failure, setFailure] = useState<null | {
    error: unknown;
    url: string;
  }>(null);
  const [locked, setLocked] = useState<null | {
    id: string;
    isChecking: boolean;
    isWrong: boolean;
    url: string;
  }>(null);
  const { keep, kept } = useKeptPlace(pdfPlaces, url);
  /** The page last gone to because it was asked for. */
  const askedPage = useRef<number>(undefined);
  const shownVersion = useRef<string>(undefined);
  // A file written, renamed or moved comes back at a new address, with the
  // password it had.
  const lastPassword = useRef<string>(undefined);

  const show = (id: string) => {
    const stage = kernel.capability(StageToken, id);
    const lastStage =
      shownId === null ? null : kernel.tryCapability(StageToken, shownId);
    const left = lastStage?.getViewpoint() ?? kept;
    // Both of these wait until the pages are laid out.
    if (left) {
      const { anchor, zoom } = left;
      if (!lastStage) {
        askedPage.current = atPage;
      }
      stage.goToPage(anchor.pageIndex, {
        viewpoint: {
          anchor: {
            ...anchor,
            pageIndex: Math.min(anchor.pageIndex, stage.getPageCount() - 1),
          },
          zoom,
        },
      });
    } else if (atPage !== undefined) {
      askedPage.current = atPage;
      stage.goToPage(atPage - 1, { behavior: "instant" });
    }
    documents.setActive(id);
    setLocked(null);
    setShownId(id);
    if (shownId !== null) {
      void documents.close(shownId);
    }
  };
  const onOpened = useEffectEvent(show);

  useEffect(() => {
    const leaving = new AbortController();
    const isLeft = () => leaving.signal.aborted;
    let lockedId: string | undefined;
    void (async () => {
      try {
        const response = await fetch(url, { signal: leaving.signal });
        if (!response.ok) {
          throw new Error(`The file could not be read (${response.status})`);
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        const version = await bytesVersion(bytes);
        if (isLeft() || version === shownVersion.current) {
          return;
        }
        const password = openedPasswords.get(url) ?? lastPassword.current;
        const { document } = await documents.open(
          { bytes, kind: "bytes" },
          {
            activate: false,
            signal: leaving.signal,
            ...(password === undefined ? {} : { password }),
          },
        );
        if (isLeft()) {
          void documents.close(document.id);
          return;
        }
        shownVersion.current = version;
        if (document.status === "locked") {
          lockedId = document.id;
          setLocked({
            id: document.id,
            isChecking: false,
            isWrong: false,
            url,
          });
          return;
        }
        if (password !== undefined) {
          openedPasswords.set(url, password);
        }
        onOpened(document.id);
      } catch (error) {
        if (!isLeft()) {
          setFailure({ error, url });
        }
      }
    })();
    return () => {
      leaving.abort();
      if (
        lockedId !== undefined &&
        documents.get(lockedId)?.status === "locked"
      ) {
        void documents.close(lockedId);
      }
    };
  }, [documents, url]);

  // For this tab drawn afresh, once it has been behind others for a while.
  const leave = useEffectEvent((id: string) => {
    const stage = kernel.tryCapability(StageToken, id);
    if (stage) {
      keep(stage.getViewpoint());
    }
  });
  useLayoutEffect(() => {
    if (shownId === null) {
      return;
    }
    return () => {
      leave(shownId);
    };
  }, [shownId]);

  // Another page asked for while the document is open.
  useEffect(() => {
    if (
      shownId === null ||
      atPage === undefined ||
      atPage === askedPage.current
    ) {
      return;
    }
    askedPage.current = atPage;
    kernel
      .capability(StageToken, shownId)
      .goToPage(atPage - 1, { behavior: "instant" });
  }, [atPage, kernel, shownId]);

  const isLocked = locked?.url === url;
  useLayoutEffect(() => {
    if (isLocked) {
      onLocked();
    }
  }, [isLocked, onLocked]);

  if (failure?.url === url) {
    throw openError(failure.error);
  }
  if (isLocked) {
    return (
      <ViewerPasswordContext
        value={{
          isChecking: locked.isChecking,
          isWrong: locked.isWrong,
          onSubmit: (password) => {
            setLocked({ ...locked, isChecking: true, isWrong: false });
            documents.unlock(locked.id, { password }).then(
              () => {
                openedPasswords.set(url, password);
                lastPassword.current = password;
                show(locked.id);
              },
              () => {
                setLocked({ ...locked, isChecking: false, isWrong: true });
              },
            );
          },
        }}
      >
        <ViewerFallbackCard
          error={
            new PdfOpenError({
              code: "locked",
              details: undefined,
              reason: "password",
            })
          }
        />
      </ViewerPasswordContext>
    );
  }
  if (shownId === null) {
    return <FileLoading />;
  }
  return (
    <DocumentScope id={shownId}>
      <PdfDocumentView />
    </DocumentScope>
  );
}

function openError(error: unknown) {
  if (!(error instanceof PluginError)) {
    return error;
  }
  return new PdfOpenError({
    code: error.code,
    details: error.details,
    // The engine answers a file that is not a PDF as input it cannot take.
    reason: error.code === "invalid-input" ? "format" : "other",
  });
}

function PdfDocumentView() {
  const [railOpen, setRailOpen] = useState(false);
  const [railShows, setRailShows] = useState<"contents" | "thumbnails">(
    "thumbnails",
  );
  const [query, setQuery] = useState("");
  const [pageArea, setPageArea] = useState<HTMLDivElement | null>(null);
  const pageAreaRef = useRef<HTMLDivElement | null>(null);
  const pageAreaRefs = (element: HTMLDivElement | null) => {
    pageAreaRef.current = element;
    setPageArea(element);
  };
  const hasContents = usePdfHasContents();
  const stage = usePdfStage();
  const { currentPageIndex, pageCount, zoomLevel, zoomMode } = useStageState();
  const zoom = useZoomGlide(stage, zoomLevel);
  const { activeHitIndex, hitCount } = useSearchState();
  const search = useSearch();
  useAskAboutSelection(pageArea);

  // An emptied query clears the highlights. The first match of a new one
  // comes into view; one searched again because the file was written leaves
  // the reader where they are.
  const revealedQuery = useRef("");
  useEffect(() => {
    if (query === "") {
      revealedQuery.current = "";
      search.clear();
      return;
    }
    const timer = setTimeout(() => {
      void search
        .search({ text: query })
        .then(({ hitCount: found, status }) => {
          if (status !== "complete" || revealedQuery.current === query) {
            return;
          }
          revealedQuery.current = query;
          if (found > 0) {
            search.revealActiveHit();
          }
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [query, search]);

  useEffect(() => {
    if (!pageArea) {
      return;
    }
    const onScreenScroll = (event: Event) => {
      if (event instanceof CustomEvent) {
        stage.scrollBy({
          top: event.detail * pageArea.clientHeight * SCREEN_SCROLL_SHARE,
        });
      }
    };
    pageArea.addEventListener(SCREEN_SCROLL_EVENT, onScreenScroll);
    return () => {
      pageArea.removeEventListener(SCREEN_SCROLL_EVENT, onScreenScroll);
    };
  }, [pageArea, stage]);

  return (
    <>
      <ViewerToolbar>
        <ViewerRailToggle
          onToggle={() => {
            setRailOpen((open) => !open);
          }}
          open={railOpen}
          shows={railShows}
        />
        <ViewerPageControl
          count={pageCount}
          onPageChange={(page) => {
            stage.goToPage(page - 1);
          }}
          page={currentPageIndex + 1}
        />
        <ViewerToolbarSpacer />
        <ViewerZoomControl
          isFit={zoomMode === "fit-width"}
          onFit={zoom.fit}
          onZoomChange={zoom.to}
          zoom={zoom.level}
        />
        <ViewerFindControl
          activeMatch={activeHitIndex}
          matchCount={hitCount}
          onNextMatch={() => {
            search.nextHit();
          }}
          onPreviousMatch={() => {
            search.previousHit();
          }}
          onQueryChange={setQuery}
          query={query}
        />
      </ViewerToolbar>

      <ViewerBody
        isRailWide={hasContents}
        rail={
          hasContents ? (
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
                  <PdfContents />
                ) : (
                  <PdfThumbnailRail />
                )}
              </div>
            </Tabs>
          ) : (
            <PdfThumbnailRail />
          )
        }
        railOpen={railOpen}
      >
        {/* Copies the selected text while the focus is in this viewer. The
            highlight is the engine's, over a picture of the page, so the
            browser has nothing selected of its own. */}
        <SelectionClipboard target={pageAreaRef} />
        {/* Takes the focus so the keys that scroll and copy are this viewer's.
            The right button is stopped before it descends: any press clears
            the selection, so right-clicking a highlight to reach for Copy
            would wipe the very thing being copied. Nothing here is text the
            browser can select, so a drag would otherwise paint its own
            selection over the pages' layers. */}
        <div
          className="absolute inset-0 outline-none select-none"
          data-screen-scroll
          onKeyDown={(event) => {
            const scroll = keyScroll(event, event.currentTarget.clientHeight);
            if (scroll) {
              event.preventDefault();
              stage.scrollBy(scroll);
            }
          }}
          onPointerDownCapture={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            if (event.button === 2) {
              event.stopPropagation();
            }
          }}
          ref={pageAreaRefs}
          tabIndex={-1}
        >
          <Stage
            className="size-full bg-muted/40 outline-none"
            overlay={
              <>
                <PdfScrollbar axis="y" />
                <PdfScrollbar axis="x" />
              </>
            }
          >
            {(page) => (
              <div
                className="absolute inset-0"
                data-pdf-page={page.pageIndex + 1}
              >
                <RenderLayer />
                <SearchLayer />
                <SelectionLayer />
                <PdfLinkLayer />
              </div>
            )}
          </Stage>
        </div>
      </ViewerBody>
    </>
  );
}

function PdfScrollbar({ axis }: { axis: "x" | "y" }) {
  return (
    <Scrollbar
      axis={axis}
      thumbStyle={{
        background: "color-mix(in oklab, var(--foreground) 35%, transparent)",
      }}
    />
  );
}

/**
 * Offers a finished selection to Instrument. The highlight is the engine's,
 * drawn over a picture, so the button stands where the drag was let go, held
 * to the page under it so it scrolls with the page.
 */
function useAskAboutSelection(pageArea: HTMLDivElement | null) {
  const askSelection = useAskSelection();
  const documents = useDocuments();
  const selection = useSelection();
  const released = useRef<null | {
    element: HTMLElement;
    x: number;
    y: number;
  }>(null);

  useEffect(() => {
    if (!askSelection || !pageArea) {
      return;
    }
    const onUp = (event: PointerEvent) => {
      const element =
        event.target instanceof HTMLElement ? event.target : pageArea;
      const box = element.getBoundingClientRect();
      released.current = {
        element,
        x: event.clientX - box.left,
        y: event.clientY - box.top,
      };
    };
    pageArea.addEventListener("pointerup", onUp, true);
    return () => {
      pageArea.removeEventListener("pointerup", onUp, true);
      askSelection.present(null);
    };
  }, [askSelection, pageArea]);

  useSelectionEvent(
    (events) => events.onChanged,
    () => {
      askSelection?.present(null);
    },
  );
  useSelectionEvent(
    (events) => events.onCommitted,
    () => {
      const at = released.current;
      const pages = selection
        .listSelectedPages()
        .map((page) => documents.getPageIndex(page) + 1);
      if (!askSelection || !at || pages.length === 0) {
        return;
      }
      const first = Math.min(...pages);
      const last = Math.max(...pages);
      askSelection.present({
        location: first === last ? `page ${first}` : `pages ${first}-${last}`,
        quote: selection.readText(),
        reference: {
          contextElement: at.element,
          getBoundingClientRect: () => {
            const box = at.element.getBoundingClientRect();
            return new DOMRect(box.left + at.x, box.top + at.y - 4, 0, 0);
          },
        },
      });
    },
  );
}

const LINE_SCROLL = 40;
/** Further than any document goes, which stops at its end. */
const TO_THE_END = 1e9;

/**
 * How far a key scrolls the pages, as it would a scroller of the browser's.
 * A key pressed in a field stays with the field.
 */
function keyScroll(
  event: KeyboardEvent<HTMLElement>,
  height: number,
): null | { behavior?: "smooth"; left?: number; top?: number } {
  const { target } = event;
  if (
    event.altKey ||
    (target instanceof HTMLElement &&
      (target.isContentEditable || target.matches("input, textarea, select")))
  ) {
    return null;
  }
  if (commandKeyHeld(event)) {
    return event.key === "ArrowUp"
      ? { top: -TO_THE_END }
      : event.key === "ArrowDown"
        ? { top: TO_THE_END }
        : null;
  }
  const screen = height * SCREEN_SCROLL_SHARE;
  switch (event.key) {
    case " ": {
      return { behavior: "smooth", top: event.shiftKey ? -screen : screen };
    }
    case "ArrowDown": {
      return { top: LINE_SCROLL };
    }
    case "ArrowLeft": {
      return { left: -LINE_SCROLL };
    }
    case "ArrowRight": {
      return { left: LINE_SCROLL };
    }
    case "ArrowUp": {
      return { top: -LINE_SCROLL };
    }
    case "End": {
      return { top: TO_THE_END };
    }
    case "Home": {
      return { top: -TO_THE_END };
    }
    case "PageDown": {
      return { behavior: "smooth", top: screen };
    }
    case "PageUp": {
      return { behavior: "smooth", top: -screen };
    }
    default: {
      return null;
    }
  }
}

function PdfThumbnailRail() {
  const pages = usePdfStage();
  const thumbnails = usePdfStage(ThumbnailStageToken);
  const currentPageIndex = useStageState((state) => state.currentPageIndex);

  // Only as far as it takes to show the page the reader is on.
  useEffect(() => {
    thumbnails.reveal(currentPageIndex, { behavior: "instant" });
  }, [currentPageIndex, thumbnails]);

  return (
    <Stage
      // Each thumbnail stacks by itself, so its ground goes behind its page
      // and not behind the rail.
      className="h-full *:isolate"
      pageChrome={({ pageIndex }) => (
        <button
          className="group absolute inset-0 text-[10px] text-muted-foreground tabular-nums"
          onClick={() => {
            pages.goToPage(pageIndex);
          }}
          type="button"
        >
          <span
            className={cn(
              "absolute inset-0 -z-10 rounded-md",
              pageIndex === currentPageIndex
                ? "bg-accent"
                : "group-hover:bg-muted",
            )}
          />
          <span className="absolute inset-x-0 bottom-0.5">{pageIndex + 1}</span>
        </button>
      )}
      token={ThumbnailStageToken}
    >
      {() => <RenderLayer thumbnail />}
    </Stage>
  );
}
