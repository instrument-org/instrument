import { cn } from "@/client/lib/utils";
import {
  type DocumentBlock,
  DocxEditorViewer,
  type DocxPageLayoutInfo,
  DocxWordHighlights,
  extractDocumentBlocks,
  revealDocxSource,
  useDocxEditor,
  useDocxPageLayout,
  useDocxViewerThumbnails,
} from "@extend-ai/react-docx";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { FileLoading } from "../file-loading";
import { findDocxMatches } from "./docx-find";
import { DocxCommentCard, DocxMarkupToggle } from "./docx-markup";
import { ACTIVE_MATCH_COLOR, MATCH_COLOR } from "./use-find-highlights";
import { useFitWidth } from "./use-fit-width";
import { useVisiblePage } from "./use-visible-page";
import { ViewerBody } from "./viewer-surface";
import {
  ViewerFindControl,
  ViewerPageControl,
  ViewerRailToggle,
  ViewerToolbar,
  ViewerToolbarSpacer,
  ViewerZoomControl,
} from "./viewer-toolbar";

const THUMBNAIL_WIDTH = 104;
// The library clamps its zoom to 10–200%, so the toolbar stops where it does.
const MAX_DOCX_ZOOM = 2;
// The room the library adds beside every page while comments show.
const COMMENTS_WIDTH = 300;
// How long `revealPage` waits for the viewer to mount the page it jumped to.
const REVEAL_CORRECTION_FRAMES = 10;

/**
 * DOCX rendering goes through the library's editor controller in `read-only`
 * mode rather than its lightweight `ReactDocxViewer`. Only the editor path
 * paginates and virtualizes, which is what makes a long document usable.
 *
 * Find searches the library's extracted text rather than the DOM, since only
 * the pages near the viewport are rendered (see `findDocxMatches`). The
 * library draws the highlights onto whichever pages are mounted and scrolls an
 * unmounted match's page into existence to reveal it.
 */
export function DocxViewer({
  filename,
  url,
}: {
  filename: string;
  url: string;
}) {
  // The library otherwise takes Cmd+Z, Shift+Cmd+Z and Cmd+Y window-wide while
  // a document is open, in a tab kept mounted out of sight too, canceling the
  // keys before the folder's undo of a rename or a move to the Trash sees them.
  // A read-only document has nothing to undo (`patches/@extend-ai__react-docx`).
  const editor = useDocxEditor({
    historyShortcuts: false,
    initialFileName: filename,
  });
  const [railOpen, setRailOpen] = useState(false);
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(
    null,
  );
  // The highlights take a ref, the rest of the viewer the state above.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // The editor controller's own `currentPage` tracks the caret, which in
  // read-only mode never moves off whatever the paginator touched last -- a
  // freshly opened document reports its final page. Reading the scroll position
  // against the rendered page wrappers is what answers "what am I looking at".
  const currentPage = useVisiblePage({
    pageIndexAttribute: "data-docx-page-index",
    scrollElement,
  });
  const { layout } = useDocxPageLayout(editor);
  // A document with changes or comments opens with them showing: without them
  // a changed figure reads as if it had always been there.
  const [wantsMarkup, setWantsMarkup] = useState(true);
  const { comments, trackedChanges } = editor;
  const showsChanges = wantsMarkup && trackedChanges.length > 0;
  const showsComments = wantsMarkup && comments.length > 0;
  // Fitted by default: a Word page is 8.5in of content, which overflows the
  // artifact panel at any usual panel width, so opening at 100% means opening
  // on a horizontal scrollbar.
  const { fit, isFit, selectZoom, zoom } = useFitWidth({
    container: scrollElement,
    contentWidth: layout.pageWidthPx + (showsComments ? COMMENTS_WIDTH : 0),
    initialFit: true,
    max: MAX_DOCX_ZOOM,
    url,
  });

  const { data: file, error } = useQuery({
    queryFn: async () => {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Failed to load file: ${response.statusText}`);
      }
      // The importer takes a `File`, not bytes, and uses the name for its own
      // display state.
      return new File([await response.blob()], filename);
    },
    queryKey: ["docx-file", url],
    retry: false,
  });

  const importRef = useRef<null | string>(null);
  useEffect(() => {
    if (!file || importRef.current === url) {
      return;
    }
    importRef.current = url;
    void editor.importDocxFile(file);
  }, [editor, file, url]);

  // The document's text, extracted again for each document the editor loads.
  const [blocks, setBlocks] = useState<DocumentBlock[]>([]);
  useEffect(() => {
    let current = true;
    void extractDocumentBlocks(editor.model, { includeWords: true }).then(
      (document) => {
        if (current) {
          setBlocks(document.blocks);
        }
      },
    );
    return () => {
      current = false;
    };
  }, [editor.model]);

  const [query, setQuery] = useState("");
  const [activeMatch, setActiveMatch] = useState(0);
  const matches = findDocxMatches(
    blocks,
    query,
    wantsMarkup ? { comments, trackedChanges } : undefined,
  );
  const current = matches[activeMatch];
  const currentSource = current?.sourceRefs[0];
  useEffect(() => {
    if (scrollElement && currentSource) {
      // A comment is revealed by the paragraph it is on, beside it.
      revealDocxSource(
        scrollElement,
        currentSource.start === undefined
          ? currentSource.nodeId
          : currentSource,
      );
    }
  }, [scrollElement, currentSource]);

  const goToMatch = (delta: number) => {
    if (matches.length === 0) {
      return;
    }
    setActiveMatch((index) => {
      const next = (index + delta) % matches.length;
      return next < 0 ? next + matches.length : next;
    });
  };

  // The document renders in its own colors at every app theme, matching the PDF
  // viewer. The library offers a night-reader mode that inverts content, but
  // applying it here would make DOCX the only format whose pages change color
  // with the app, and its inverted body text reads washed out against the
  // shell. The surrounding chrome still follows the app theme.
  useEffect(() => {
    editor.setDocumentTheme("light");
  }, [editor]);

  // Thrown rather than rendered so it reaches the surface's `CatchBoundary`.
  if (error) {
    throw error;
  }
  if (editor.importError) {
    throw editor.importError;
  }

  const isLoading = !file || editor.isImporting;
  const scrollElementRef = (element: HTMLDivElement | null) => {
    scrollRef.current = element;
    setScrollElement(element);
  };

  return (
    <>
      <ViewerToolbar>
        <ViewerRailToggle
          onToggle={() => {
            setRailOpen((open) => !open);
          }}
          open={railOpen}
        />
        {/* Only once a document has been imported. The editor starts on an empty
            one, which is a page of nothing reported as page 1 of 1, and a
            document opened over another one shows that for as long as the
            import takes. The nonce counts documents loaded rather than tracking
            the import itself, so it stays raised while a save re-imports the
            open document and the controls it is not changing stay put. */}
        {editor.documentLoadNonce > 0 && (
          <ViewerPageControl
            count={Math.max(editor.totalPages, 1)}
            onPageChange={(page) => {
              revealPage({
                layout,
                pageIndex: page - 1,
                scrollElement,
                zoom,
              });
            }}
            page={Math.min(currentPage, Math.max(editor.totalPages, 1))}
          />
        )}
        {comments.length + trackedChanges.length > 0 && (
          <DocxMarkupToggle
            changes={trackedChanges.length}
            comments={comments.length}
            onToggle={() => {
              setWantsMarkup((wants) => !wants);
              setActiveMatch(0);
            }}
            shown={wantsMarkup}
          />
        )}
        <ViewerToolbarSpacer />
        {editor.documentLoadNonce > 0 && (
          <ViewerZoomControl
            isFit={isFit}
            max={MAX_DOCX_ZOOM}
            onFit={fit}
            onZoomChange={selectZoom}
            zoom={zoom}
          />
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
          onQueryChange={(next) => {
            setQuery(next);
            setActiveMatch(0);
          }}
          query={query}
        />
      </ViewerToolbar>

      <ViewerBody
        rail={
          <DocxThumbnailRail
            currentPage={currentPage}
            editor={editor}
            onSelect={(pageIndex) => {
              revealPage({ layout, pageIndex, scrollElement, zoom });
            }}
          />
        }
        railOpen={railOpen}
      >
        {isLoading && <FileLoading />}
        {!isLoading && (
          <div
            className="absolute inset-0 overflow-auto bg-muted/40 scroll-fade-none"
            data-docx-find-root
            ref={scrollElementRef}
          >
            <DocxEditorViewer
              className="mx-auto"
              editor={editor}
              mode="read-only"
              // Both are otherwise inferred: the scroll container by walking up
              // for the nearest scrollable ancestor, and the scale by reading
              // CSS `zoom` off the ancestor chain, which cannot see the `zoom`
              // this element sets on itself. Naming them keeps the virtual page
              // offsets in step with the toolbar instead of a frame behind.
              pageVirtualization={{ scrollElement, zoomScale: zoom }}
              renderCommentCard={(card) => (
                <DocxCommentCard
                  active={current}
                  card={card}
                  matches={matches}
                />
              )}
              // Deleted words stay in their sentence, struck through, so only
              // comments take room beside the page.
              revisionDisplay="inline"
              showComments={showsComments}
              showTrackedChanges={showsChanges}
              // The library sets CSS `zoom` on its root from this prop, in
              // percent, over any `zoom` passed in `style`.
              zoom={zoom * 100}
            />
            {/* Portalled onto the mounted pages. The library styles each one as
                an outlined box tinted by appending a hex alpha to `color`, so
                the fill and outline are restyled here to match the other
                viewers' find. */}
            <DocxWordHighlights
              rootRef={scrollRef}
              word={current?.comment ? undefined : current}
              words={matches.filter(({ comment }) => !comment)}
            />
            <style>
              {`[data-docx-find-root] [data-docx-word-highlight] { border: 0 !important; background-color: ${MATCH_COLOR} !important; }\n` +
                `[data-docx-find-root] [data-docx-highlight-active] { background-color: ${ACTIVE_MATCH_COLOR} !important; }\n` +
                // The line from a comment to its words runs through the rest
                // of their line, which reads as struck out.
                `[data-docx-find-root] [data-docx-review-connector] { display: none; }\n` +
                // The library measures a comment's height off this element and
                // sets it back as the minimum, so one measured mid-zoom only
                // grows, and pushes the comments after it down the page.
                `[data-docx-find-root] [data-docx-gutter-annotation] { min-height: 0 !important; }`}
            </style>
          </div>
        )}
      </ViewerBody>
    </>
  );
}

function DocxThumbnailRail({
  currentPage,
  editor,
  onSelect,
}: {
  currentPage: number;
  editor: ReturnType<typeof useDocxEditor>;
  onSelect: (pageIndex: number) => void;
}) {
  const { paintThumbnail, thumbnails } = useDocxViewerThumbnails(editor, {
    maxWidthPx: THUMBNAIL_WIDTH,
  });

  return (
    <div className="flex flex-col items-center gap-2 p-3">
      {thumbnails.map((thumbnail) => (
        <button
          className={cn(
            "flex flex-col items-center gap-1 rounded-md p-1",
            currentPage === thumbnail.pageNumber
              ? "bg-accent"
              : "hover:bg-muted",
          )}
          key={thumbnail.pageIndex}
          onClick={() => {
            onSelect(thumbnail.pageIndex);
          }}
          type="button"
        >
          <canvas
            className="rounded-xs bg-white shadow-sm"
            ref={(canvas) => {
              paintThumbnail(thumbnail.pageIndex, canvas);
            }}
            style={{ height: thumbnail.height, width: thumbnail.width }}
          />
          <span className="text-[10px] text-muted-foreground tabular-nums">
            {thumbnail.pageNumber}
          </span>
        </button>
      ))}
    </div>
  );
}

/**
 * Scrolls a page into view, whether or not it is currently rendered.
 *
 * The viewer exposes no imperative scroll API, so navigation goes through the
 * page wrappers' own data attribute -- but it also virtualizes, keeping only a
 * couple of pages either side of the viewport mounted. Looking the target up in
 * the DOM therefore works for a neighboring page and silently does nothing for
 * anything further away, which is most of the document.
 *
 * So the offset is computed from the page geometry, and the DOM lookup is only
 * a correction once the target has mounted. The computed offset assumes a
 * uniform page height, which is what makes the correction worth doing: a
 * document that changes page size mid-way would otherwise land near the target
 * rather than on it.
 *
 * Scoped to the viewer's own scroll container rather than the document: a tab
 * keeps its viewer mounted while Quick Look renders a second one for the same
 * file, so a global lookup always resolves to the tab's copy and Quick Look's
 * navigation would scroll the hidden viewer.
 */
function revealPage({
  layout,
  pageIndex,
  scrollElement,
  zoom,
}: {
  layout: DocxPageLayoutInfo;
  pageIndex: number;
  scrollElement: HTMLElement | null;
  zoom: number;
}) {
  if (!scrollElement) {
    return;
  }

  const findTarget = () =>
    scrollElement.querySelector(`[data-docx-page-index="${pageIndex}"]`);

  const mounted = findTarget();
  if (mounted) {
    mounted.scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }

  const stride =
    (layout.pageHeightPx + layout.viewportDefaults.pageGapPx) * zoom;
  scrollElement.scrollTo({ behavior: "instant", top: pageIndex * stride });

  // The jump mounts the page; landing exactly on it needs the real element,
  // which only exists once the viewer has rendered that window. How many frames
  // that takes is the viewer's business, so the correction is retried over a
  // short window and then abandoned: the computed offset already lands close,
  // so giving up is a near miss rather than a failure to navigate.
  const landedAt = scrollElement.scrollTop;
  let attempts = REVEAL_CORRECTION_FRAMES;
  const correct = () => {
    // A scroll position that is no longer where the jump left it means the user
    // has taken over, and correcting now would drag them back off their page.
    if (Math.abs(scrollElement.scrollTop - landedAt) > 1) {
      return;
    }
    const target = findTarget();
    if (target) {
      target.scrollIntoView({ behavior: "instant", block: "start" });
      return;
    }
    attempts -= 1;
    if (attempts > 0) {
      requestAnimationFrame(correct);
    }
  };
  requestAnimationFrame(correct);
}
