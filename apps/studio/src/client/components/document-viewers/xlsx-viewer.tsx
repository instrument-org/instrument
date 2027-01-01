import { fileLine } from "@/client/components/toast-leads";
import { ReadOnlyNote } from "@/client/components/read-only-note";
import { SaveFailedPill } from "@/client/components/save-failed-pill";
import { useMarkUpdated } from "@/client/components/updated-note";
import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { versionOfComputerFileUrl } from "@/client/lib/computer-file-url";
import { displayLocale } from "@/client/lib/display-locale";
import { keptByTab } from "@/client/lib/kept-by-tab";
import { isKeyboardNowhere, leaveField } from "@/client/lib/keyboard-home";
import {
  type SaveStatus,
  usePullOnDiskChange,
  useSessionOnFile,
} from "@/client/lib/live-file";
import { logger } from "@/client/lib/logger";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import {
  useXlsxViewerController,
  type XlsxCellAddress,
  type XlsxCellEditorOverlayRenderProps,
  type XlsxCellEditorSession,
  type XlsxViewerController,
  XlsxViewerProvider,
  XlsxViewer as XlsxWorkbookViewer,
} from "@extend-ai/react-xlsx";
import { getSheetsWasmModule } from "@extend-ai/react-xlsx/internal";
import { useQuery } from "@tanstack/react-query";
import { isEqual, list, sleep } from "radashi";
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
import { bytesVersion } from "./bytes-version";
import { holdPicture } from "./held-picture";
import { markdownCell, useAskSelection } from "./ask-selection-context";
import { tableClipboardItem, type TableCopyFormat } from "./table-clipboard";
import { TableCopyMenu } from "./table-copy-menu";
import { useCopyShortcut } from "./use-copy-shortcut";
import { ACTIVE_MATCH_COLOR, MATCH_COLOR } from "./use-find-highlights";
import {
  ViewerFindControl,
  ViewerRowCount,
  ViewerToolbar,
  ViewerToolbarSpacer,
  ViewerZoomControl,
} from "./viewer-toolbar";
import {
  createXlsxEditSession,
  type XlsxEditSession,
  type XlsxRefusal,
} from "./xlsx-edit-session";
import { calculateWorkbook } from "./xlsx-calculate";
import { keepCopiedCells, selectedBlock } from "./xlsx-clipboard";
import { type KeptPlaces, useKeptPlace } from "./kept-place";
import { readFormula } from "./xlsx-cell-entry";
import { editingController, isTextCell, openedText } from "./xlsx-editing";
import { useFormulaClicks } from "./xlsx-formula-clicks";
import { cellName } from "./xlsx-formulas";
import { type SheetsEngine } from "./xlsx-save";
import { useXlsxFind, type XlsxSearch } from "./xlsx-find";
import { type HeldKeys, holdKeys } from "./xlsx-held-keys";
import { forEngine, withRelativeTargets } from "./xlsx-package";

/** Past this a workbook opens read only: each save compares every cell it uses twice over. */
export const MAX_EDITABLE_BYTES = 8 * 1024 * 1024;

/** How many rows from the top a column's header is looked for in. */
const HEADER_ROWS = 100;

/** Where a workbook stands as it closes, for going on there when it is opened again. */
interface WorkbookPlace {
  /** The cell selected in a workbook open to edit, and what its row and column say. */
  selected: null | {
    cell: XlsxCellAddress;
    column: ReturnType<typeof columnHeader>;
    /** Whether the grid had the keyboard. */
    hasKeyboard: boolean;
    row: string[];
  };
  scroll: { left: number; top: number };
  sheet: string;
  zoomScale: number;
}

const workbookPlaces = keptByTab<KeptPlaces<WorkbookPlace>>();

/** Why a workbook opens read only where it could be edited, or undefined when it opens to edit. */
export function workbookReadOnlyNote(
  extension: string | undefined,
  byteLength: number,
) {
  return extension === "xlsm" || extension === "xltm"
    ? "Workbooks with macros can’t be edited."
    : extension !== "xlsx"
      ? "Workbooks in this format can’t be edited."
      : byteLength > MAX_EDITABLE_BYTES
        ? "This workbook is too large to edit."
        : undefined;
}

/**
 * A workbook. Where the surface is the file's own place (its tab), it is
 * edited in place and saved as it is edited; a glance at the file (Quick
 * Look) only reads it. A `hostPath` that changes is the file renamed or moved,
 * and the workbook goes on as it was.
 */
export function XlsxViewer({
  editable = false,
  filename,
  hostPath,
  url,
}: {
  editable?: boolean;
  filename: string;
  hostPath?: string;
  url: string;
}) {
  const extension = filename.split(".").at(-1)?.toLowerCase();
  const edits = editable && hostPath !== undefined && extension === "xlsx";
  // An edited workbook is read again only when something else writes it,
  // never on its own saves, which also move the URL's version, or a move of
  // the file.
  const [reads, setReads] = useState(0);
  const [viewer] = useState(() => crypto.randomUUID());
  const { keep, kept } = useKeptPlace(workbookPlaces, url);
  /** Where the workbook that closed stood, until the one opened after it is there. */
  const placeRef = useRef(kept);
  const { onReturned, openAgain } = useHeldKeys({
    hostPath,
    placeRef,
    readAgain: () => {
      setReads((count) => count + 1);
    },
  });
  const { frameRef, onClosing, onDrawn } = usePictureWhileClosed();
  // Out here, a search goes on in the workbook saved over the one it began in.
  const [search, setSearch] = useState<XlsxSearch>({ at: null, query: "" });
  const shownMatchRef = useRef("");
  const { onFieldClosing, onFieldOpen } = useSearchKeyboard(frameRef);
  // The engine is handed bytes rather than the URL so the package can be
  // read first: its relationship targets are made relative (`xlsx-package.ts`)
  // or the engine drops the charts, images, comments and tables they name.
  const { data, error } = useQuery({
    queryFn: async () => {
      const original = await fetchBytes(url);
      const bytes = await (edits && original.byteLength <= MAX_EDITABLE_BYTES
        ? forEngine(original)
        : withRelativeTargets(original));
      return {
        engine: edits ? await getSheetsWasmModule() : undefined,
        file: bytes.slice().buffer,
        original,
        // What the workbook is told apart by from the one saved over it.
        version: edits ? await bytesVersion(original) : url,
      };
    },
    // A workbook that doesn't save stays open until the one saved over it has
    // been read. One that does is closed first, for `useHeldKeys`.
    placeholderData: (previous) =>
      edits && (previous?.original.byteLength ?? 0) <= MAX_EDITABLE_BYTES
        ? undefined
        : previous,
    // Read for this viewer alone: under its path, another file put where this
    // one was would be read into this one's workbook.
    queryKey: edits ? ["xlsx-file", viewer, reads] : ["xlsx-file", url],
    ...(edits ? { gcTime: 0 } : {}),
    // A read again would open the workbook anew, taking the person's undo
    // history and an unsaved edit's note with it; writes from elsewhere
    // arrive through the session and the URL's version.
    refetchOnReconnect: !edits,
    refetchOnWindowFocus: !edits,
    retry: false,
  });
  const saves =
    edits &&
    data !== undefined &&
    data.original.byteLength <= MAX_EDITABLE_BYTES;
  // With no saves of its own to tell apart, a workbook too large to edit is
  // read again whenever the file's version changes, as a viewer is. A rename
  // or a move keeps the version.
  const version = versionOfComputerFileUrl(url);
  const [shownVersion, setShownVersion] = useState(version);
  if (version !== "" && version !== shownVersion) {
    setShownVersion(version);
    if (edits && !saves && shownVersion !== "") {
      setReads((count) => count + 1);
    }
  }
  // The parent leaves the "Updated" note to a workbook that saves, so one
  // too large to edit shows it itself when a write from elsewhere comes in.
  const markUpdated = useMarkUpdated();
  const fromElsewhere = edits && !saves && reads > 0;
  useEffect(() => {
    if (fromElsewhere && data) {
      markUpdated();
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once per workbook read
  }, [data]);
  // Thrown rather than rendered so it reaches the surface's `CatchBoundary`.
  if (error) {
    throw error;
  }
  const readOnly =
    editable && data
      ? workbookReadOnlyNote(extension, data.original.byteLength)
      : undefined;
  const workbook = data ? (
    <XlsxWorkbook
      editing={
        edits && readOnly === undefined && data.engine
          ? {
              engine: data.engine,
              hostPath,
              onReopen: openAgain,
              original: data.original,
              readDisk: () => fetchBytes(url),
              version: data.version,
            }
          : undefined
      }
      file={data.file}
      find={{ search, setSearch, shownRef: shownMatchRef }}
      keepPlace={keep}
      key={data.version}
      onClosing={() => {
        onFieldClosing();
        onClosing();
      }}
      onOpen={onFieldOpen}
      onReturned={(gridInCell) => {
        onDrawn();
        onReturned(gridInCell);
      }}
      placeRef={placeRef}
      readOnly={readOnly}
    />
  ) : (
    <FileLoading />
  );
  return (
    <div className="relative min-h-0 flex-1">
      <div className="absolute inset-0 flex flex-col" ref={frameRef}>
        {workbook}
      </div>
    </div>
  );
}

/**
 * Spreadsheets get no page rail: a workbook has sheets rather than pages.
 *
 * The toolbar follows the other tables' (`data-grid.tsx`): the row count, then
 * Copy table and search, with zoom before it since a sheet's widths and
 * formatting make it worth having. It has no Filter rows or Columns: the library reads a sheet's
 * hidden rows and columns from the file but has no call to hide one, and a
 * row or column resized to nothing stops at its minimum size.
 *
 * `showDefaultToolbar` covers the library's whole header, sheet tabs included,
 * so turning it off means supplying the tabs here. They sit at the bottom,
 * where a spreadsheet's tabs belong, rather than above the grid.
 */
function XlsxWorkbook({
  editing,
  file,
  find,
  keepPlace,
  onClosing,
  onOpen,
  onReturned,
  placeRef,
  readOnly,
}: {
  /** Where the workbook is edited in place: the file it saves to, as it was opened. */
  editing?: {
    engine: SheetsEngine;
    hostPath: string;
    onReopen: () => void;
    original: Uint8Array;
    readDisk: () => Promise<Uint8Array>;
    version: string;
  };
  file: ArrayBuffer;
  find: Omit<Parameters<typeof useXlsxFind>[0], "controller">;
  keepPlace: (place: WorkbookPlace) => void;
  /** The workbook is about to go, and is still on screen. */
  onClosing: () => void;
  /** The workbook's row is on screen, before its cells are. */
  onOpen: () => void;
  onReturned: (gridInCell: HTMLElement | null) => void;
  /** Where to go on from, in a workbook opened again; left there again as this one closes. */
  placeRef: RefObject<null | WorkbookPlace>;
  /** Why a workbook in the file's own place opens read only. */
  readOnly?: string;
}) {
  // Both of these belong on the controller, not the viewer component: the
  // component reads its editing state from whichever controller it is handed,
  // and only builds one from its own props when no controller is supplied.
  // `readOnly` on the component alone leaves cell editing, paste and undo live;
  // `allowResizeInReadOnly` on the component alone leaves columns stuck at
  // their stored widths, because the controller is what resolves the two into
  // its own `canResizeReadOnly`.
  const library = useXlsxViewerController({
    allowResizeInReadOnly: true,
    calculateWorkbook: editing && calculateWorkbook,
    // Without its `fileName`, which it scrolls back to the top on a change of.
    file,
    readOnly: editing === undefined,
  });
  const { openCellRef, typedText } = useOpenCell();
  const controller = editing
    ? editingController(library, {
        copy: () => copyBlock(library, editing.hostPath),
        engine: editing.engine,
        file: editing.hostPath,
        locale: displayLocale,
        onBrokenFormula: () => {
          toast.warning("There’s a problem with this formula", {
            description: "It was saved as text.",
            line: fileLine({ path: editing.hostPath }),
          });
        },
        typedText,
      })
    : library;

  const [grid, setGrid] = useState<HTMLDivElement | null>(null);

  const saving = useXlsxSaves({ controller, editing, grid, openCellRef });
  useReturnToPlace({
    controller,
    grid,
    isEdited: editing !== undefined,
    keepPlace,
    onReturned,
    placeRef,
  });

  const { step, ...found } = useXlsxFind({ controller, ...find });

  const opening = useEffectEvent(onOpen);
  const closing = useEffectEvent(onClosing);
  // Before its canvases are freed.
  useLayoutEffect(() => {
    opening();
    return () => {
      closing();
    };
  }, []);
  useFreedCanvases(grid);

  // The grid is a canvas and the selected range lives in the controller, so the
  // browser has nothing to copy and Chromium's menu offers nothing. The library
  // ships a `copy` handler on the grid, but the browser only raises that event
  // for a DOM selection, which a canvas can never carry, so the shortcut is
  // what makes a selection reachable at all.
  //
  // Everything below it is ours because the library's own clipboard path
  // cannot run here, for two independent reasons. `copySelectionToClipboard`
  // puts an `application/x-react-xlsx-range+json` blob alongside the text, and
  // Chromium's async clipboard rejects the whole write for any type outside
  // its small permitted set. And the payload it would write comes back null in
  // the first place: the cells live in the parse worker, so the main thread has
  // no worksheet to read, which is also why the library's `copy` handler bails.
  // Cell values come from the worker instead, through `getCellSnapshotAsync`.
  // The rows are read asynchronously and the clipboard entry is handed the
  // promise rather than awaited, which is what keeps the write attached to the
  // gesture that asked for it.
  // A workbook open to edit has its cells on the main thread, and copies its
  // selection with the formulas kept for a paste (`copyBlock`).
  const copyRange = (
    range: null | ReturnType<typeof selectedRange>,
    format?: TableCopyFormat,
  ) => {
    if (!range) {
      return false;
    }
    navigator.clipboard
      .write([tableClipboardItem(readRange({ controller, range }), format)])
      .catch((error: unknown) => {
        logger.error("Copying the spreadsheet failed", error);
      });
    return true;
  };

  useCopyShortcut({
    container: grid,
    onCopy: () => {
      if (!editing) {
        return copyRange(selectedRange(controller));
      }
      // An open cell's own text is the browser's to copy.
      const isInOpenCell = document.activeElement?.closest(
        "[data-xlsx-cell-editor]",
      );
      if (isInOpenCell || !selectedBlock(controller)) {
        return false;
      }
      void controller.copySelectionToClipboard();
      return true;
    },
  });

  // A block of cells dragged out on the canvas offers itself to Instrument,
  // quoted with its sheet and range. The button stands where the drag ended,
  // since the grid's cells are not elements to stand it over. The controller
  // records the selection a render after the pointer lets go, so the release
  // is kept and the button is placed once the selection it made is current.
  const askSelection = useAskSelection();
  const [release, setRelease] = useState<null | { x: number; y: number }>(null);
  useEffect(() => {
    if (!grid || !askSelection) {
      return;
    }
    const onDown = () => {
      setRelease(null);
      askSelection.present(null);
    };
    const onUp = (event: PointerEvent) => {
      const box = grid.getBoundingClientRect();
      setRelease({ x: event.clientX - box.left, y: event.clientY - box.top });
    };
    grid.addEventListener("pointerdown", onDown, true);
    grid.addEventListener("pointerup", onUp, true);
    return () => {
      grid.removeEventListener("pointerdown", onDown, true);
      grid.removeEventListener("pointerup", onUp, true);
      askSelection.present(null);
    };
  }, [askSelection, grid]);

  const range = selectedRange(controller);
  const sheetName = controller.activeSheet?.name;
  const rangeKey = range
    ? `${range.firstRow}:${range.firstCol}:${range.lastRow}:${range.lastCol}`
    : "";
  const place = useEffectEvent(() => {
    if (!askSelection || !grid || !release) {
      return;
    }
    const block = range;
    if (
      !block ||
      sheetName === undefined ||
      (block.firstRow === block.lastRow && block.firstCol === block.lastCol)
    ) {
      askSelection.present(null);
      return;
    }
    const { x, y } = release;
    askSelection.present({
      location: `${sheetName}!${cellName(block.firstRow, block.firstCol)}:${cellName(block.lastRow, block.lastCol)}`,
      quote: readRange({ controller, range: block }).then((values) =>
        quoteRange(block, values),
      ),
      reference: {
        contextElement: grid,
        getBoundingClientRect: () => {
          const now = grid.getBoundingClientRect();
          return new DOMRect(now.left + x, now.top + y - 4, 0, 0);
        },
      },
    });
  });
  // Placed again only when the release or the range itself changes, not on
  // every render of the controller.
  useEffect(() => {
    place();
  }, [askSelection, grid, release, rangeKey, sheetName]);

  // Thrown rather than rendered so it reaches the surface's `CatchBoundary`.
  if (controller.error) {
    throw controller.error;
  }

  // Sheets render in their own colors at every app theme, matching the PDF and
  // DOCX viewers: a workbook's cell fills and conditional formatting are
  // content, not chrome, and inverting them changes what the data looks like.
  return (
    <XlsxViewerProvider controller={controller} isDark={false}>
      <ViewerToolbar>
        {/* The sheet's used rows as the sheet numbers them: a workbook names
            no header row, so the first row counts. */}
        <ViewerRowCount
          total={(controller.activeSheet?.maxUsedRow ?? -1) + 1}
        />
        <ViewerToolbarSpacer />
        <TableCopyMenu
          onCopy={(format) => {
            copyRange(usedRange(controller), format);
          }}
        />
        {/* The library counts zoom in Excel's units, where 100 is 100%, and
            clamps to its own range; handing it a 1 lands at the 10% floor. The
            readout comes back off the controller so a trackpad pinch on the
            grid moves the toolbar with it. */}
        <ViewerZoomControl
          max={controller.maxZoomScale / 100}
          min={controller.minZoomScale / 100}
          onZoomChange={(level) => {
            controller.setZoomScale(level * 100);
          }}
          zoom={controller.zoomScale / 100}
        />
        <ViewerFindControl
          {...found}
          onLeave={(field) => {
            // In the cell found, for the arrows and what is typed next.
            const cells = controller.activeCell && gridElementIn(grid);
            if (cells) {
              cells.focus({ preventScroll: true });
            } else {
              leaveField(field);
            }
          }}
          onNextMatch={() => {
            step(1);
          }}
          onPreviousMatch={() => {
            step(-1);
          }}
          query={find.search.query}
        />
      </ViewerToolbar>

      {readOnly !== undefined && <ReadOnlyNote>{readOnly}</ReadOnlyNote>}
      <div className="relative min-h-0 flex-1" ref={setGrid}>
        <style>
          {`[data-xlsx-range-highlight] { border: 0; background-color: ${MATCH_COLOR}; }\n` +
            // Marks lie over the words, so the one gone to is told apart by
            // its edge, and its words stay as dark.
            `[data-xlsx-range-highlight="0"] { box-shadow: inset 0 0 0 2px ${ACTIVE_MATCH_COLOR}; }`}
        </style>
        {controller.isLoading && <FileLoading />}
        {!controller.isLoading && (
          <XlsxWorkbookViewer
            // Row and column resizing stays available where editing is off,
            // since a truncated column is unreadable otherwise.
            allowResizeInReadOnly
            className="absolute inset-0"
            controller={controller}
            renderCellEditorOverlay={(cell) => (
              <OpenCell
                cell={cell}
                controller={library}
                engine={editing?.engine}
                grid={grid}
                openCellRef={openCellRef}
              />
            )}
            rounded={false}
            showDefaultToolbar={false}
          />
        )}
        {saving.status === "error" && (
          <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center">
            <SaveFailedPill onRetry={saving.retry} />
          </div>
        )}
      </div>

      {controller.sheets.length > 1 && (
        <div className="shrink-0 border-t border-border/60">
          <div className="flex h-9 items-center gap-1 overflow-x-auto scroll-fade-x px-2 select-none">
            {controller.sheets.map((sheet, index) => (
              <button
                aria-current={
                  controller.activeSheetIndex === index ? "true" : undefined
                }
                className={cn(
                  "shrink-0 rounded-md px-2 py-1 text-xs whitespace-nowrap",
                  controller.activeSheetIndex === index
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground hover:bg-muted",
                )}
                key={sheet.name}
                onClick={() => {
                  controller.setActiveSheetIndex(index);
                }}
                type="button"
              >
                {sheet.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </XlsxViewerProvider>
  );
}

/**
 * Saves the workbook as it is edited, where it is edited in place: each new
 * revision of the controller's workbook is an edit, saved once editing rests.
 */
function useXlsxSaves({
  controller,
  editing,
  grid,
  openCellRef,
}: {
  controller: XlsxViewerController;
  editing:
    | undefined
    | {
        hostPath: string;
        onReopen: () => void;
        original: Uint8Array;
        readDisk: () => Promise<Uint8Array>;
        version: string;
      };
  grid: HTMLDivElement | null;
  openCellRef: RefObject<null | XlsxCellEditorSession>;
}) {
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [session, setSession] = useState<null | XlsxEditSession>(null);
  const markUpdated = useMarkUpdated();
  const readEdited = useEffectEvent(() => controller.getXlsxBytes());
  const undo = useEffectEvent(() => {
    if (!controller.canUndo) {
      return false;
    }
    const { activeCell } = controller;
    // Drawn at once: the library closes the open cell as it draws the undo,
    // and a key pressed before then would open one.
    flushSync(() => {
      controller.undo();
      // The library's undo goes back to the cell it changed, and the next
      // value typed belongs in the one gone on to.
      if (activeCell) {
        controller.selectCell(activeCell);
      }
    });
    return true;
  });
  const fileNow = useEffectEvent(() => editing);
  const { revision } = controller;
  const seen = useRef(revision);
  const isReported = useEffectEvent(() => revision === seen.current);
  // A cell's editor closes in the render that has what was typed, a moment
  // before the effect below reports it as an edit, and the next key can open
  // another by then.
  const whenIdle = useEffectEvent(async () => {
    do {
      await whenNoCellIsEdited(grid);
      await sleep(0);
    } while (!isReported() || isCellOpen(grid));
  });
  const start = useEffectEvent(() => {
    if (!editing) {
      return;
    }
    const line = () =>
      fileLine({ path: fileNow()?.hostPath ?? editing.hostPath });
    const next = createXlsxEditSession({
      commitCell: () => {
        // Drawn at once, as the effect below reports the edit once it is.
        flushSync(() => openCellRef.current?.commit());
      },
      hostPath: editing.hostPath,
      onRefused: (refusals) => {
        toast.warning(
          refusals.length === 1 ? "Change undone" : "Changes undone",
          {
            description: [...new Set(refusals.map(refusalSentence))].join(" "),
            line: line(),
          },
        );
      },
      onReopen: ({ changedOnDisk }) => {
        if (changedOnDisk) {
          markUpdated();
        }
        editing.onReopen();
      },
      onState: (saveState) => {
        setStatus(saveState.status);
        if (saveState.status === "error" && !saveState.isTold) {
          toast.error("Couldn’t save your changes", { line: line() });
        }
      },
      original: editing.original,
      readDisk: () => (fileNow() ?? editing).readDisk(),
      readEdited,
      undo,
      version: editing.version,
      whenIdle,
    });
    setSession(next);
    return () => {
      void next.destroy();
    };
  });
  // The session is the file's for the component's life; the caller keys the
  // component on the version it opened.
  useEffect(() => start(), []);

  useSessionOnFile(editing?.hostPath ?? "", session);
  usePullOnDiskChange(editing?.hostPath ?? "", session, {
    enabled: session !== null,
  });

  useEffect(() => {
    if (revision !== seen.current) {
      seen.current = revision;
      session?.edited();
    }
  }, [revision, session]);

  // A cell still open as the workbook closes. Its editor is gone, with what
  // was typed in it, by the time the session ends, and nothing is drawn again
  // to report the edit.
  const commitOnClose = useEffectEvent(() => {
    if (openCellRef.current?.commit()) {
      session?.edited();
    }
  });
  useLayoutEffect(
    () => () => {
      commitOnClose();
    },
    [],
  );

  return {
    retry: () => {
      session?.retrySave();
    },
    status,
  };
}

/**
 * Opens the workbook again, holding what is pressed from then on when its grid
 * had the keyboard. It is pressed in the cell the workbook goes on in
 * (`useReturnToPlace`), and the person is told when there is none.
 */
function useHeldKeys({
  hostPath,
  placeRef,
  readAgain,
}: {
  hostPath: string | undefined;
  placeRef: RefObject<null | WorkbookPlace>;
  readAgain: () => void;
}) {
  const heldRef = useRef<HeldKeys | null>(null);
  const letGo = () => {
    const held = heldRef.current;
    heldRef.current = null;
    held?.stop();
    if (held?.hasEdit() && hostPath !== undefined) {
      toast.warning("Change undone", {
        description: refusalSentence({ kind: "uncarried" }),
        line: fileLine({ path: hostPath }),
      });
    }
  };
  const isUp = useIsActiveTab();
  const onLeft = useEffectEvent(letGo);
  useEffect(() => {
    if (!isUp) {
      onLeft();
    }
  }, [isUp]);
  useEffect(
    () => () => {
      onLeft();
    },
    [],
  );
  return {
    onReturned: (gridInCell: HTMLElement | null) => {
      const held = heldRef.current;
      if (!gridInCell || !held) {
        letGo();
        return;
      }
      void held.pressIn(gridInCell).then((isDone) => {
        if (heldRef.current !== held) {
          return;
        }
        if (isDone) {
          heldRef.current = null;
        } else if (gridInCell.isConnected) {
          letGo();
        }
        // Else the workbook is being opened once more, and the rest is pressed there.
      });
    },
    openAgain: () => {
      heldRef.current = heldRef.current ?? holdKeys();
      // Closed at once: a key pressed before then would open a cell in it.
      flushSync(readAgain);
      if (!placeRef.current?.selected?.hasKeyboard) {
        letGo();
      }
    },
  };
}

/**
 * Goes on where the workbook stood when it was opened again: on its sheet, at
 * its zoom, and in its cell where that cell's row and column still say the
 * same, so the next key is typed in it. Leaves its own place as it closes.
 */
function useReturnToPlace({
  controller,
  grid,
  isEdited,
  keepPlace,
  onReturned,
  placeRef,
}: {
  controller: XlsxViewerController;
  grid: HTMLDivElement | null;
  isEdited: boolean;
  keepPlace: (place: WorkbookPlace) => void;
  /** The workbook is where it goes on, with its grid where that is in the cell it was in, with the keyboard. */
  onReturned: (gridInCell: HTMLElement | null) => void;
  placeRef: RefObject<null | WorkbookPlace>;
}) {
  const sheet = controller.isLoading ? undefined : controller.activeSheet?.name;
  const { activeCell, zoomScale } = controller;
  /** The place whose cell was just selected, until the grid is drawn with it. */
  const selecting = useRef<null | WorkbookPlace["selected"]>(null);
  const goOn = useEffectEvent(() => {
    const at = placeRef.current;
    if (!at) {
      return;
    }
    const index = controller.sheets.findIndex(({ name }) => name === at.sheet);
    if (index !== -1 && sheet !== at.sheet) {
      // Its cells can be read once it is the sheet on show.
      controller.setActiveSheetIndex(index);
      return;
    }
    if (index !== -1 && zoomScale !== at.zoomScale) {
      // It scrolls as far as it did once it is as large.
      controller.setZoomScale(at.zoomScale);
      return;
    }
    placeRef.current = null;
    if (index === -1 || activeCell) {
      onReturned(null);
      return;
    }
    const scroller = gridElementIn(grid);
    const { selected } = at;
    if (!selected) {
      onReturned(null);
      scroller?.scrollTo(at.scroll);
      return;
    }
    if (
      !isEqual(rowText(controller, selected.cell.row), selected.row) ||
      !isEqual(columnHeader(controller, selected.cell.col), selected.column)
    ) {
      onReturned(null);
      return;
    }
    selecting.current = selected;
    controller.selectCell(selected.cell);
    scroller?.scrollTo(at.scroll);
  });
  useEffect(() => {
    if (sheet !== undefined) {
      goOn();
    }
  }, [sheet, zoomScale]);

  const onSelected = useEffectEvent(() => {
    const scroller = gridElementIn(grid);
    // The keyboard went to the viewer around the grid as the grid closed.
    if (
      selecting.current?.hasKeyboard &&
      (isKeyboardNowhere() || document.activeElement?.contains(grid))
    ) {
      scroller?.focus({ preventScroll: true });
    }
    selecting.current = null;
    onReturned(scroller?.contains(document.activeElement) ? scroller : null);
  });
  // The grid's keys go by the cell it was last drawn with, so it has the
  // keyboard only once that is this one.
  useEffect(() => {
    if (activeCell && selecting.current) {
      onSelected();
    }
  }, [activeCell]);

  const leave = useEffectEvent(() => {
    const scroller = gridElementIn(grid);
    // One still set is where this workbook has yet to go itself.
    if (placeRef.current || sheet === undefined || !scroller) {
      return;
    }
    const place = {
      scroll: { left: scroller.scrollLeft, top: scroller.scrollTop },
      selected:
        isEdited && activeCell
          ? {
              cell: activeCell,
              column: columnHeader(controller, activeCell.col),
              hasKeyboard: scroller.contains(document.activeElement),
              row: rowText(controller, activeCell.row),
            }
          : null,
      sheet,
      zoomScale,
    };
    placeRef.current = place;
    keepPlace(place);
  });
  useLayoutEffect(
    () => () => {
      leave();
    },
    [],
  );
}

/** Frames the grid takes to draw the cells it was scrolled to. */
const DRAWN_FRAMES = 3;

/**
 * A picture of the workbook over the one saved over it, from when the first
 * closes until the second is where it goes on (`holdPicture`).
 */
function usePictureWhileClosed() {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const letGoRef = useRef<(() => void) | null>(null);
  const isDrawnRef = useRef(false);
  const isGoneRef = useRef(false);
  useLayoutEffect(() => {
    isGoneRef.current = false;
    // Runs before the workbook's own, which then has nothing to hold.
    return () => {
      isGoneRef.current = true;
      letGoRef.current?.();
    };
  }, []);
  return {
    frameRef,
    onClosing: () => {
      const frame = frameRef.current;
      if (!frame || isGoneRef.current) {
        return;
      }
      letGoRef.current?.();
      isDrawnRef.current = false;
      let frames = 0;
      letGoRef.current = holdPicture(frame, () => {
        frames += isDrawnRef.current ? 1 : 0;
        return frames > DRAWN_FRAMES;
      });
    },
    onDrawn: () => {
      isDrawnRef.current = true;
    },
  };
}

/** Leaves the keyboard in the search field, where it was in the text, when a workbook is saved over. */
function useSearchKeyboard(frameRef: RefObject<HTMLDivElement | null>) {
  const caretRef = useRef<[number | null, number | null] | null>(null);
  const field = () =>
    frameRef.current?.querySelector<HTMLInputElement>(
      "[data-viewer-toolbar] input",
    );
  return {
    onFieldClosing: () => {
      const input = field();
      caretRef.current =
        input && input === document.activeElement
          ? [input.selectionStart, input.selectionEnd]
          : null;
    },
    onFieldOpen: () => {
      const caret = caretRef.current;
      caretRef.current = null;
      const input = field();
      // It went to the viewer around the field as the field closed.
      if (
        caret &&
        input &&
        (isKeyboardNowhere() || document.activeElement?.contains(input))
      ) {
        input.focus({ preventScroll: true });
        input.setSelectionRange(...caret);
      }
    },
  };
}

/**
 * Frees the grid's canvases as the workbook closes, some 30 MB of graphics
 * memory. What remembers the elements that scrolled (the router's scroll
 * restoration, `kept-scrolls.tsx`) keeps the closed grid until the next
 * navigation, and a file another program keeps saving closes one per save.
 */
function useFreedCanvases(grid: HTMLDivElement | null) {
  useLayoutEffect(
    () => () => {
      for (const canvas of grid?.querySelectorAll("canvas") ?? []) {
        canvas.width = 0;
      }
    },
    [grid],
  );
}

function useOpenCell() {
  const openCellRef = useRef<null | XlsxCellEditorSession>(null);
  return {
    openCellRef,
    /** What is typed in the open cell, still there to read as it closes. */
    typedText: () =>
      openCellRef.current?.getValue() ?? openCellRef.current?.value,
  };
}

/**
 * The cell open for typing, kept within reach for closing it when the workbook
 * goes. A date or a percentage opens as one rather than as its number, and a
 * formula that can't be read keeps the cell open on Enter or Tab. A click on
 * the sheet can write a reference in a formula. Any other Return goes on to
 * the next row.
 */
function OpenCell({
  cell,
  controller,
  engine,
  grid,
  openCellRef,
}: {
  cell: XlsxCellEditorOverlayRenderProps;
  controller: XlsxViewerController;
  engine: SheetsEngine | undefined;
  grid: HTMLDivElement | null;
  openCellRef: RefObject<null | XlsxCellEditorSession>;
}) {
  useEffect(() => {
    openCellRef.current = cell;
  });
  const open = useEffectEvent(() => {
    const { context, value } = cell;
    const text = openedText(controller, context.cell, displayLocale);
    if (text !== undefined && value === context.originalValue) {
      cell.setValue(text);
    }
  });
  useLayoutEffect(() => {
    open();
  }, []);
  useFormulaClicks({
    cell,
    grid,
    isText: () => isTextCell(controller, cell.context.cell),
  });
  const [isBroken, setIsBroken] = useState(false);
  const { editorElement } = cell;
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const entry = cell.getValue() ?? "";
    const isLeaving = event.key === "Enter" || event.key === "Tab";
    if (
      isLeaving &&
      !event.isComposing &&
      engine &&
      /^\s*=[^+-]/.test(entry) &&
      !readFormula(entry, engine)
    ) {
      event.preventDefault();
      event.stopPropagation();
      setIsBroken(true);
      return;
    }
    if (!isLeaving) {
      setIsBroken(false);
    }
    enterAndGoOn(event, cell, grid);
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      onKeyDown(event);
    };
    // Ahead of the library's own, which closes the cell.
    editorElement.addEventListener("keydown", listen, true);
    return () => {
      editorElement.removeEventListener("keydown", listen, true);
    };
  }, [editorElement]);
  return isBroken ? (
    <div
      className="absolute top-full left-0 mt-1 rounded-md bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground shadow-float-md"
      role="alert"
    >
      There’s a problem with this formula
    </div>
  ) : null;
}

/**
 * Return in an open cell: enters what was typed, then goes down a row, or up
 * with Shift. The library closes the cell and stays in it. Its grid does move
 * on a Return with no cell open, past merged cells and hidden rows, so the
 * grid is handed the press once the cell has closed.
 */
function enterAndGoOn(
  event: KeyboardEvent,
  cell: XlsxCellEditorSession,
  grid: HTMLDivElement | null,
) {
  const { altKey, ctrlKey, isComposing, key, metaKey, shiftKey } = event;
  if (
    key !== "Enter" ||
    altKey ||
    ctrlKey ||
    metaKey ||
    isComposing ||
    // Closed at once, as the grid moves only once it shows no cell open.
    !flushSync(() => cell.commit())
  ) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  gridElementIn(grid)?.dispatchEvent(
    new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key,
      shiftKey,
    }),
  );
}

/** Why a change was taken back out of the workbook, for the person who made it. */
function refusalSentence(refusal: XlsxRefusal) {
  switch (refusal.kind) {
    case "protected": {
      return `“${refusal.sheet}” is protected, so this change can’t be saved.`;
    }
    case "refused": {
      return `Saving this change would remove ${new Intl.ListFormat(
        displayLocale,
        { type: "conjunction" },
      ).format(refusal.loses)} from the workbook.`;
    }
    case "uncarried": {
      return "The file changed before this change could be saved.";
    }
  }
}

/**
 * Settles once no cell of the grid has its editor open: undoing or opening
 * the workbook again would throw away what is typed in it.
 */
function whenNoCellIsEdited(grid: HTMLDivElement | null) {
  return new Promise<void>((resolve) => {
    if (!grid || !isCellOpen(grid)) {
      resolve();
      return;
    }
    const observer = new MutationObserver(() => {
      if (!isCellOpen(grid)) {
        observer.disconnect();
        resolve();
      }
    });
    observer.observe(grid, { childList: true, subtree: true });
  });
}

function isCellOpen(grid: HTMLDivElement | null) {
  return Boolean(
    grid?.isConnected && grid.querySelector("[data-xlsx-cell-editor]"),
  );
}

/** The library's own grid, which scrolls and takes the keys. */
function gridElementIn(grid: HTMLDivElement | null) {
  return grid?.querySelector<HTMLElement>('[role="grid"]');
}

/** What a row of the sheet on show says, less the blanks at its end, in a workbook open to edit. */
function rowText(controller: XlsxViewerController, row: number) {
  const values = list(
    0,
    Math.max(controller.activeSheet?.maxUsedCol ?? 0, 0),
  ).map((col) => controller.getCellDisplayValue({ col, row }));
  return values.slice(0, values.findLastIndex((value) => value !== "") + 1);
}

/**
 * What tells a column of the sheet on show from another: the first row that
 * says something in it, up to and including it. Null for one that says nothing
 * near the top.
 */
function columnHeader(controller: XlsxViewerController, col: number) {
  const read = (row: number, at: number) =>
    controller.getCellDisplayValue({ col: at, row });
  const lastRow = Math.min(
    Math.max(controller.activeSheet?.maxUsedRow ?? 0, 0),
    HEADER_ROWS - 1,
  );
  const row = list(0, lastRow).find((each) => read(each, col) !== "");
  return row === undefined
    ? null
    : { row, values: list(0, col).map((at) => read(row, at)) };
}

async function fetchBytes(url: string) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Failed to load file: ${response.statusText}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

/** A block of cells as a small Markdown table, headed by the sheet's own row numbers and column letters. */
function quoteRange(
  range: NonNullable<ReturnType<typeof selectedRange>>,
  values: string[][],
) {
  const letters = list(range.firstCol, range.lastCol).map((col) =>
    cellName(0, col).replace(/\d+$/, ""),
  );
  return [
    `|   | ${letters.join(" | ")} |`,
    `| --- | ${letters.map(() => "---").join(" | ")} |`,
    ...values.map(
      (row, index) =>
        `| ${range.firstRow + index + 1} | ${row.map(markdownCell).join(" | ")} |`,
    ),
  ].join("\n");
}

async function readRange({
  controller,
  range,
}: {
  controller: XlsxViewerController;
  range: NonNullable<ReturnType<typeof selectedRange>>;
}) {
  const sheetIndex = controller.activeSheet?.workbookSheetIndex ?? 0;
  const readCell = controller.getCellSnapshotAsync;
  return Promise.all(
    list(range.firstRow, range.lastRow).map((row) =>
      Promise.all(
        list(range.firstCol, range.lastCol).map(async (col) => {
          if (!readCell) {
            return controller.getCellDisplayValue({ col, row });
          }
          const snapshot = await readCell(sheetIndex, row, col);
          return snapshot.displayValue;
        }),
      ),
    ),
  );
}

/** Copies the selected cells of a workbook open to edit, keeping their formulas for a paste. */
async function copyBlock(controller: XlsxViewerController, file: string) {
  const block = selectedBlock(controller);
  if (!block) {
    return false;
  }
  const id = keepCopiedCells(controller, block, file);
  const shown = block.rows.map((row) =>
    block.cols.map((col) => controller.getCellDisplayValue({ col, row })),
  );
  try {
    await navigator.clipboard.write([tableClipboardItem(shown, "table", id)]);
    return true;
  } catch (error) {
    logger.error("Copying the spreadsheet failed", error);
    return false;
  }
}

/**
 * The block a copy should take: the dragged selection, or the single clicked
 * cell, which is the far more common case and the one the controller records
 * as `activeCell` alone.
 *
 * Corners are ordered, since dragging up or left leaves the range inverted, and
 * clamped to the sheet's used extent so selecting whole columns copies the data
 * rather than a million blank rows.
 */
function selectedRange(controller: XlsxViewerController) {
  const range = controller.selection ?? {
    end: controller.activeCell,
    start: controller.activeCell,
  };
  const sheet = controller.activeSheet;
  if (!range.start || !range.end || !sheet) {
    return null;
  }
  const lastRow = Math.min(
    Math.max(range.start.row, range.end.row),
    sheet.maxUsedRow,
  );
  const lastCol = Math.min(
    Math.max(range.start.col, range.end.col),
    sheet.maxUsedCol,
  );
  const firstRow = Math.min(range.start.row, range.end.row);
  const firstCol = Math.min(range.start.col, range.end.col);
  if (lastRow < firstRow || lastCol < firstCol) {
    return null;
  }
  return { firstCol, firstRow, lastCol, lastRow };
}

/**
 * Everything the active sheet actually holds, for a copy that was not asked to
 * respect a selection. The same clamp as `selectedRange`: a sheet's grid is a
 * million rows and its data is not.
 */
function usedRange(controller: XlsxViewerController) {
  const sheet = controller.activeSheet;
  if (!sheet || sheet.maxUsedRow < 0 || sheet.maxUsedCol < 0) {
    return null;
  }
  return {
    firstCol: 0,
    firstRow: 0,
    lastCol: sheet.maxUsedCol,
    lastRow: sheet.maxUsedRow,
  };
}
