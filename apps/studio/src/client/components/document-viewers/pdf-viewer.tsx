import { keptByTab } from "@/client/lib/kept-by-tab";
import { useGesturesFor } from "@/client/hooks/use-open-target";
import { finishBeforeLeaving } from "@/client/lib/before-leaving";
import {
  SCREEN_SCROLL_EVENT,
  SCREEN_SCROLL_SHARE,
} from "@/client/lib/screen-scroll";
import { toast } from "@/client/lib/toast";
import { registerUnsavedCopy } from "@/client/lib/unsaved-copies";
import { registerOpenEditor } from "@/client/lib/unsaved-files";
import { cn, commandKeyHeld } from "@/client/lib/utils";
import { ZOOM_LEVELS } from "@/client/lib/zoom-levels";
import { rpcClient } from "@/client/rpc/client";
import { actionsPlugin, useActionsUiAdapter } from "@embedpdf/react/actions";
import {
  AnnotationLayer,
  annotationPlugin,
  useAnnotation,
  useAnnotationEvent,
} from "@embedpdf/react/annotation";
import { FormLayer, formPlugin, useFormEvent } from "@embedpdf/react/form";
import {
  historyPlugin,
  useHistory,
  useHistoryEvent,
} from "@embedpdf/react/history";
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
import { signaturePlugin, useSignatureEvent } from "@embedpdf/react/signature";
import {
  Scrollbar,
  Stage,
  type StageCapability,
  stagePlugin,
  StageToken,
  useStage as usePdfStage,
  useStageState,
} from "@embedpdf/react/stage";
import { stampPlugin, useStamp } from "@embedpdf/react/stamp";
import {
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { FileLoading } from "../file-loading";
import { useGroupTab } from "../window/group-tab";
import { useMarkUpdated } from "../updated-note";
import { Tabs, TabsList, TabsTrigger } from "../ui/tabs";
import { useAskSelection } from "./ask-selection-context";
import { bytesVersion } from "./bytes-version";
import { type KeptPlaces, useKeptPlace } from "./kept-place";
import { PDF_ACCENT } from "./pdf-accent";
import { addressOf } from "./pdf-address";
import { PdfContents, usePdfHasContents } from "./pdf-contents";
import {
  dismissUnsaved,
  savePdfCopy,
  sayChangedOnDisk,
  sayDiscarded,
  sayNotSaved,
  sayUnsaved,
} from "./pdf-edit-toasts";
import { createPdfEdits, type PdfEdits, type PdfEditsState } from "./pdf-edits";
import { PdfKernel } from "./pdf-kernel";
import { PdfLinkLayer } from "./pdf-links";
import { PdfSaveControl } from "./pdf-save-control";
import { PdfSignControl } from "./pdf-sign-control";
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
  // A form's own scripts add up its totals and check its dates, in a sandbox
  // of the library's. What a file asks for as it opens (a page to go to, an
  // alert) is left out: the reader's place is ours to keep.
  actionsPlugin({
    javascript: { enabled: true },
    openSequence: "off",
    triggers: { document: false, page: false },
  }),
  formPlugin({ fields: { tint: 0.12, tintColor: PDF_ACCENT } }),
  historyPlugin(),
  // Only a signature can be moved or deleted; the comments and highlights a
  // file came with are read.
  annotationPlugin({
    afterCreate: { select: true, tool: "default" },
    editable: ["stamp"],
  }),
  stampPlugin(),
  signaturePlugin({ mode: "visual" }),
];

/** The viewers a file is open to edit in, by its path. */
const editorsAt = new Map<string, Set<PdfEdits>>();
/** The files just left, each settled once its edits are kept. */
const leavingAt = new Map<string, Promise<void>>();

/**
 * A PDF. Where the surface is the file's own place (its tab), its form can be
 * filled in and it can be signed, and Save writes that to the file; a glance
 * at the file only reads it. A `hostPath` that changes is the file renamed or
 * moved, and the document goes on as it was.
 */
export function PdfViewer({
  atPage,
  editable = false,
  hostPath,
  url,
}: {
  /** The page to open at, counted from 1. */
  atPage?: number;
  editable?: boolean;
  filename: string;
  hostPath?: string;
  url: string;
}) {
  const [editState, setEditState] = useState<PdfEditsState>({
    isEdited: false,
    isSaving: false,
  });
  const [edits] = useState(() =>
    editable && hostPath !== undefined
      ? createPdfEdits({ hostPath, onState: setEditState })
      : null,
  );
  useEditsKept(edits, hostPath);
  const rootRef = useRef<HTMLDivElement>(null);
  const holdRef = useRef<HTMLDivElement>(null);
  const releaseHeldView = useHeldView(rootRef, holdRef);
  return (
    // The same box as the viewer's own content area, so a view left here
    // lays out the same in the next viewer's layer.
    <div className="relative flex min-h-0 flex-1 flex-col" ref={rootRef}>
      <PdfKernel
        fallback={<FileLoading />}
        onLeaving={async () => {
          if (edits && hostPath !== undefined) {
            await leaveEdits(edits, hostPath);
          }
        }}
        plugins={PLUGINS}
      >
        <PdfDocument
          editState={editState}
          edits={edits}
          hostPath={hostPath}
          onLocked={releaseHeldView}
          url={url}
          {...(atPage === undefined ? {} : { atPage })}
        />
      </PdfKernel>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-10 flex flex-col empty:hidden"
        ref={holdRef}
      />
    </div>
  );
}

/**
 * Keeps a file's edits as the window or the app goes, and gives them to what
 * the window does with an open file. A close or a quit asks first where they
 * could not be kept.
 */
function useEditsKept(edits: null | PdfEdits, hostPath: string | undefined) {
  const tabId = useGroupTab()?.id;
  useEffect(() => {
    if (!edits || hostPath === undefined) {
      return;
    }
    edits.moveTo(hostPath);
    const editors = editorsAt.get(hostPath) ?? new Set();
    editorsAt.set(hostPath, editors.add(edits));
    const withdraw = registerUnsavedCopy(
      hostPath,
      async () => (await edits.copy())?.data ?? null,
    );
    // Each job runs once, and a close or a quit asked for can still be called
    // off, so the job puts itself back for the next one.
    let stop = () => {};
    const keepBeforeLeaving = () => {
      stop = finishBeforeLeaving(() => {
        keepBeforeLeaving();
        return edits.keep();
      });
    };
    keepBeforeLeaving();
    return () => {
      stop();
      withdraw();
      editors.delete(edits);
      if (editors.size === 0) {
        editorsAt.delete(hostPath);
      }
    };
  }, [edits, hostPath]);
  useEffect(() => {
    if (!edits || hostPath === undefined) {
      return;
    }
    return registerOpenEditor({
      discard: edits.letGo,
      flush: edits.flush,
      hasFailed: edits.hasFailed,
      hostPath,
      isUnsaved: edits.isUnkept,
      tabId,
    });
  }, [edits, hostPath, tabId]);
}

/**
 * Keeps what the person did to a file they have left, and says so where they
 * don't have it open somewhere else.
 */
async function leaveEdits(edits: PdfEdits, hostPath: string) {
  const left = edits.keep().then(
    (edited) => {
      if (edited && !editorsAt.has(hostPath)) {
        sayUnsaved(hostPath, edited);
      }
    },
    (error: unknown) => {
      sayNotSaved(hostPath, null, error);
    },
  );
  leavingAt.set(hostPath, left);
  await left;
  edits.forget();
  if (leavingAt.get(hostPath) === left) {
    leavingAt.delete(hostPath);
  }
}

/** Where each tab's visits left a PDF. */
const pdfPlaces =
  keptByTab<KeptPlaces<ReturnType<StageCapability["getViewpoint"]>>>();

/**
 * Opens the file at `url`, and again at each new address it comes at, having
 * been written, renamed or moved. The document on screen stays until the next
 * is ready, which goes on at its place and zoom. One with edits not saved
 * stays, whatever is written to the file, and is opened with them where they
 * were left.
 */
function PdfDocument({
  atPage,
  edits,
  editState,
  hostPath,
  onLocked,
  url,
}: {
  atPage?: number;
  edits: null | PdfEdits;
  editState: PdfEditsState;
  hostPath: string | undefined;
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
    source: PdfSource;
    url: string;
  }>(null);
  const { keep, kept: keptPlace } = useKeptPlace(pdfPlaces, url);
  const markUpdated = useMarkUpdated();
  /** Counts the times the file is asked for again from its start. */
  const [reads, setReads] = useState(0);
  /** The page last gone to because it was asked for. */
  const askedPage = useRef<number>(undefined);
  const shownVersion = useRef<string>(undefined);
  // A file written, renamed or moved comes back at a new address, with the
  // password it had.
  const lastPassword = useRef<string>(undefined);

  const show = (id: string, source: PdfSource) => {
    const stage = kernel.capability(StageToken, id);
    const lastStage =
      shownId === null ? null : kernel.tryCapability(StageToken, shownId);
    const left = lastStage?.getViewpoint() ?? keptPlace;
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
    edits?.show({ ...source, read: () => documents.download(id) });
    documents.setActive(id);
    setLocked(null);
    setShownId(id);
    if (shownId !== null) {
      void documents.close(shownId);
    }
  };
  const onOpened = useEffectEvent(show);
  /** The file as the person left it, where they had edits not saved. */
  const readKept = useEffectEvent(async (version: string) => {
    if (!edits || hostPath === undefined) {
      return null;
    }
    await leavingAt.get(hostPath);
    dismissUnsaved(hostPath);
    try {
      return await rpcClient.files.unsavedEdits.call({
        path: hostPath,
        version,
      });
    } catch (error) {
      toast.error("Couldn’t open your unsaved changes", { cause: error });
      return null;
    }
  });
  const onChangedOnDisk = useEffectEvent(async () => {
    const edited = await edits?.copy();
    if (edited && hostPath !== undefined) {
      sayChangedOnDisk(hostPath, edited.data);
    }
  });

  useEffect(() => {
    const leaving = new AbortController();
    const isLeft = () => leaving.signal.aborted;
    let lockedId: string | undefined;
    const open = async () => {
      let bytes = await readBytes(url, leaving.signal);
      const version = await bytesVersion(bytes);
      // A save of ours comes back as a new address too, perhaps before the
      // save has said which version it wrote.
      await edits?.settled();
      const shown = edits ? edits.baseVersion() : shownVersion.current;
      if (isLeft() || version === shown) {
        return;
      }
      if (edits?.isEdited()) {
        await onChangedOnDisk();
        return;
      }
      const kept = await readKept(version);
      if (isLeft()) {
        return;
      }
      if (kept) {
        bytes = new Uint8Array(await kept.data.arrayBuffer());
      }
      const source = {
        baseVersion: kept?.baseVersion ?? version,
        isEdited: kept !== null,
      };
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
          source,
          url,
        });
        return;
      }
      if (password !== undefined) {
        openedPasswords.set(url, password);
      }
      onOpened(document.id, source);
      // The parent leaves it to an editor to say so.
      if (edits && shown !== undefined) {
        markUpdated();
      }
      if (kept && kept.baseVersion !== version) {
        await onChangedOnDisk();
      }
    };
    open().catch((error: unknown) => {
      if (!isLeft()) {
        setFailure({ error, url });
      }
    });
    return () => {
      leaving.abort();
      if (
        lockedId !== undefined &&
        documents.get(lockedId)?.status === "locked"
      ) {
        void documents.close(lockedId);
      }
    };
  }, [documents, edits, markUpdated, reads, url]);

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
                show(locked.id, locked.source);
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
      <PdfDocumentView
        editing={
          edits && hostPath !== undefined && documents.canDownload(shownId)
            ? {
                edits,
                hostPath,
                onDiscarded: () => {
                  edits.forget();
                  setReads((count) => count + 1);
                },
                state: editState,
              }
            : null
        }
      />
    </DocumentScope>
  );
}

async function readBytes(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`The file could not be read (${response.status})`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

/** What a document was opened from: the version of the file, and whether it has edits that are not in it. */
type PdfSource = { baseVersion: string; isEdited: boolean };

/** A document that can be filled in and signed. */
type PdfEditing = {
  edits: PdfEdits;
  hostPath: string;
  /** The edits are gone, and the file is to be shown as it is on disk. */
  onDiscarded: () => void;
  state: PdfEditsState;
};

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

/** What the person can do with their edits to a document. */
function pdfSaving({ edits, hostPath, onDiscarded }: PdfEditing) {
  const save = async () => {
    try {
      if ((await edits.save()) === "changed") {
        const edited = await edits.copy();
        if (edited) {
          sayChangedOnDisk(hostPath, edited.data);
        }
      }
    } catch (error) {
      const edited = await edits.copy().catch(() => null);
      sayNotSaved(hostPath, edited?.data ?? null, error);
    }
  };
  const saveCopy = async () => {
    const edited = await edits.copy();
    if (edited) {
      savePdfCopy(hostPath, edited.data);
    }
  };
  const discard = async () => {
    const edited = await edits.discard();
    onDiscarded();
    if (edited) {
      sayDiscarded(hostPath, () => {
        void rpcClient.files.keepUnsavedEdits
          .call({
            baseVersion: edited.baseVersion,
            data: new Blob([edited.data]),
            path: hostPath,
          })
          .then(onDiscarded)
          .catch((error: unknown) => {
            toast.error("Couldn’t restore your changes", { cause: error });
          });
      });
    }
  };
  return { discard, save, saveCopy };
}

function PdfDocumentView({ editing }: { editing: null | PdfEditing }) {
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
  usePdfScripts();
  const editingKeys = useNotedEdits(editing);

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
    <div
      className="contents"
      onKeyDown={(event) => {
        if (
          editing?.state.isEdited &&
          commandKeyHeld(event) &&
          !event.shiftKey &&
          event.key.toLowerCase() === "s"
        ) {
          event.preventDefault();
          void pdfSaving(editing).save();
        }
      }}
    >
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
        {editing?.state.isEdited && <PdfSaving editing={editing} />}
        {editing && (
          <PdfSignControl
            onSigned={() => {
              pageAreaRef.current?.focus({ preventScroll: true });
              editingKeys.onPress();
            }}
          />
        )}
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
          onBlur={editingKeys.onLeftField}
          onInput={editingKeys.onInput}
          onKeyDown={(event) => {
            editingKeys.onKeyDown(event);
            if (event.defaultPrevented) {
              return;
            }
            const scroll = keyScroll(event, event.currentTarget.clientHeight);
            if (scroll) {
              event.preventDefault();
              stage.scrollBy(scroll);
            }
          }}
          onPointerDownCapture={(event) => {
            editingKeys.onPress();
            // A form's field takes the focus itself.
            if (!isField(event.target)) {
              event.currentTarget.focus({ preventScroll: true });
            }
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
                {editing && (
                  <>
                    <AnnotationLayer />
                    <FormLayer />
                  </>
                )}
                <PdfLinkLayer />
              </div>
            )}
          </Stage>
        </div>
      </ViewerBody>
    </div>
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

/** Save and what goes with it, up while there are edits to save. */
function PdfSaving({ editing }: { editing: PdfEditing }) {
  const { discard, save, saveCopy } = pdfSaving(editing);
  return (
    <PdfSaveControl
      isSaving={editing.state.isSaving}
      onDiscard={() => void discard()}
      onSave={() => void save()}
      onSaveCopy={() => void saveCopy()}
    />
  );
}

/** What a form's own scripts ask the app to do. */
function usePdfScripts() {
  const gesturesFor = useGesturesFor();
  useActionsUiAdapter({
    alert: (message) => {
      toast.info(message);
    },
    openUri: (uri) => {
      const url = addressOf(uri);
      if (url !== undefined) {
        gesturesFor({ kind: "page", url }).primary?.run();
      }
    },
    print: () => {
      // Print is in the file's own menu.
    },
  });
}

/**
 * Tells the edits of each change the person makes to the document, and
 * answers the keys that change it. What the document does to itself before
 * they have pressed or typed in it is not an edit.
 */
function useNotedEdits(editing: null | PdfEditing) {
  const annotation = useAnnotation();
  const history = useHistory();
  const stamp = useStamp();
  const hasPressed = useRef(false);
  const saving = editing === null ? null : editing.edits;
  const changed = () => {
    if (hasPressed.current) {
      saving?.typing(false);
      saving?.edited();
    }
  };
  useFormEvent((form) => form.onValueChanged, changed);
  useSignatureEvent((signature) => signature.onFilled, changed);
  useSignatureEvent((signature) => signature.onCleared, changed);
  useAnnotationEvent((events) => events.onCreated, changed);
  useAnnotationEvent((events) => events.onUpdated, changed);
  useAnnotationEvent((events) => events.onDeleted, changed);
  // A signature brought back by an undo is not announced as created.
  useHistoryEvent((events) => events.onUndone, changed);

  return {
    onInput: (event: FormEvent<HTMLElement>) => {
      hasPressed.current = true;
      if (isField(event.target)) {
        saving?.typing(isTextField(event.target));
        saving?.edited();
      }
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      hasPressed.current = true;
      if (saving === null || isField(event.target)) {
        return;
      }
      if (commandKeyHeld(event) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        if (event.shiftKey) {
          history.redo();
        } else {
          history.undo();
        }
      } else if (event.key === "Escape" && stamp.getArmedAsset()) {
        event.preventDefault();
        stamp.disarm();
      } else if (event.key === "Backspace" || event.key === "Delete") {
        const picked = annotation.selection
          .getSelected()
          .filter(({ ref }) => annotation.isEditable(ref));
        if (picked.length > 0) {
          event.preventDefault();
          for (const { ref } of picked) {
            void annotation.delete(ref);
          }
        }
      }
    },
    onLeftField: () => {
      saving?.typing(false);
    },
    onPress: () => {
      hasPressed.current = true;
    },
  };
}

function isField(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      // A form's boxes to tick are drawn over the page by the library.
      target.matches(
        "input, textarea, select, [role=checkbox], [role=radio], [role=listbox]",
      ))
  );
}

function isTextField(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    target.matches("input:not([type=checkbox], [type=radio]), textarea")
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
  if (event.altKey || isField(target)) {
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
      // Presses a button the keyboard is on.
      if (target instanceof HTMLElement && target.matches("button")) {
        return null;
      }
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
