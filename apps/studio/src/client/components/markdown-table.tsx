import { logger } from "@/client/lib/logger";
import { TOOLBAR_HEIGHT } from "@/shared/constants";
import { ArrowsOutSimpleIcon } from "@phosphor-icons/react/ArrowsOutSimple";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { CopyIcon } from "@phosphor-icons/react/Copy";
import { useSetAtom } from "jotai";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

import {
  tableClipboardItem,
  type TableCopyFormat,
} from "./document-viewers/table-clipboard";
import { TABLE_COPY_ALTERNATES } from "./document-viewers/table-copy-formats";
import { useStreamBlockFade } from "./markdown-chat-context";
import { readTableContents, tableRows } from "./markdown-table-rows";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { LOOK_CONTENT_SIDES, lookAtAtom } from "./window/look-at";
import { LookedAtContent } from "./window/looked-at-content";

/**
 * The block-relative top of the table, or of a row in it.
 *
 * `offsetTop` rather than a pair of bounding rects, which is what the controls
 * need: the value is written straight back as a `top`, and under the app's own
 * `zoom` a rect is in on-screen pixels while `top` is read as layout ones. The
 * table sits at the block's origin -- the frame has no box of its own to offset
 * it -- so a row measured against the table lands in the same coordinates the
 * block positions from.
 */
const offsetTop = (element: Element | null) =>
  element instanceof HTMLElement ? element.offsetTop : undefined;

// How long the row control reports a copy for.
const COPIED_MS = 2000;

// Between a control and the table's edge when the control stands beside it.
// Only the room check spends it here: the offset itself is carried on the
// control's own box (see `data-outside` in globals.css), so the gap is part of
// the control rather than a strip of transcript between the two.
const CONTROL_GAP = 8;

// How much wider than the chat shows it Quick Look has to show a table for
// Open to be offered.
const OPEN_GAIN = 32;

/**
 * The table's width with every cell on one line and in its table shape, in
 * layout px: the width Quick Look opens it at. Read by taking the frame's
 * floor and cap off it and its narrow shape for one layout, then putting them
 * back before anything is drawn.
 */
const naturalWidth = (table: HTMLTableElement) => {
  const { narrow } = table.dataset;
  delete table.dataset.narrow;
  table.style.minWidth = "0";
  table.style.maxWidth = "none";
  const width = table.offsetWidth;
  table.style.removeProperty("min-width");
  table.style.removeProperty("max-width");
  if (narrow !== undefined) {
    table.dataset.narrow = narrow;
  }
  return width;
};

/**
 * Whether Quick Look would show more of the table than the chat does: it is
 * restacked into records, or scrolls or wraps where the panel has room to lay
 * it out wider.
 */
const isCutOff = (frame: HTMLElement, table: HTMLTableElement) => {
  if (getComputedStyle(table).display === "block") {
    return true;
  }
  const scrolls = frame.scrollWidth - frame.clientWidth > 1;
  const shown = scrolls ? frame.clientWidth : table.offsetWidth;
  // The window in layout px, under the app's zoom, less the panel's margins.
  const zoom = frame.getBoundingClientRect().width / frame.offsetWidth || 1;
  const room =
    window.innerWidth / zoom - 2 * TOOLBAR_HEIGHT - LOOK_CONTENT_SIDES;
  return Math.min(naturalWidth(table), room) > shown + OPEN_GAIN;
};

/**
 * Writes that skip a value already in place.
 *
 * A write dirties the layout, and one runs per table for every measurement that
 * arrives. The queue below already keeps a batch's writes clear of that batch's
 * reads; this keeps a write that changes nothing from dirtying anything at all.
 * Reading back an inline style or an attribute costs nothing, since neither is
 * layout.
 */
const setStyle = (
  element: HTMLElement,
  property: "left" | "top",
  value: string,
) => {
  if (element.style[property] !== value) {
    element.style[property] = value;
  }
};

const setFlag = (element: HTMLElement, name: string, on: boolean) => {
  if (element.hasAttribute(name) !== on) {
    element.toggleAttribute(name, on);
  }
};

/** The transcript the block sits in, where one named itself. */
const transcriptOf = (frame: HTMLElement) => frame.closest("[data-transcript]");

/** A table's measurement, which hands back the writes that follow from it. */
type Measure = () => (() => void) | undefined;

/**
 * A table in the queue below, held by its ref rather than by its measurement.
 *
 * The measurement closes over the render that produced it, and the queue needs
 * one identity per table for the whole of its life. The ref is that identity,
 * and reading through it is what gets the measurement matching the DOM as it
 * stands rather than as it was when the table was enqueued.
 */
type Waker = RefObject<Measure | undefined>;

/**
 * One layout pass for all the tables that woke together.
 *
 * Every table in a document measures against the same width, so anything that
 * changes it -- the window, a pane opening, the document mounting -- wakes all
 * of them at once. A table that reads the layout and then writes to it dirties
 * what the next table's read has to rebuild, so a document holding a hundred
 * tables pays a hundred recalculations where one would do; a file of tables is
 * exactly the document where that stops being affordable, and it is what makes
 * dragging the window edge crawl.
 *
 * Queuing separates the halves. Every table in the batch measures, then every
 * one of them writes, and the browser lays out once for the lot. Keyed on the
 * ref, so a table woken several times before the frame lands is measured once.
 */
const waking = new Set<Waker>();
let frameRequest: number | undefined;

const flush = () => {
  frameRequest = undefined;
  const batch = [...waking];
  waking.clear();
  const writes = batch.map((waker) => waker.current?.());
  for (const write of writes) {
    write?.();
  }
};

const wake = (waker: Waker) => {
  waking.add(waker);
  frameRequest ??= requestAnimationFrame(flush);
};

const sleep = (waker: Waker) => {
  waking.delete(waker);
};

const copy = (rows: string[][], format?: TableCopyFormat) => {
  if (rows.length === 0) {
    return;
  }
  navigator.clipboard
    .write([tableClipboardItem(rows, format)])
    .catch((error: unknown) => {
      logger.error("Copying the table failed", error);
    });
};

/**
 * A Markdown table whose resting position keeps the prose's leading edge. Its
 * scroll frame spans the transcript: a leading spacer holds the table at that
 * edge until the room past the prose's trailing edge runs out, then gives way
 * or scrolls away so later columns can use the room before the prose too. It also carries the controls a table wants once it is one
 * thing rather than a run of prose: copy, copy one row, and open.
 *
 * The geometry is all in `markdown-table-row` / `-room` / `-frame`; what is
 * here is whether there is still table past either end, so a fade appears on
 * the side there is more on. That is measured here; the scroll-timeline
 * approach `scroll-fade-y` uses holds its last value when a scroller stops
 * being scrollable -- which here is every time the browser pane closes. A
 * table that scrolls under its fit (`narrow` "scroll") draws its own shadows
 * in CSS instead, a `scroll-state(scrollable:)` query among them.
 *
 * Both controls stand beside the table wherever the transcript is wide enough
 * to hold them there. Where it is not, they fall back differently, because they
 * belong to different things: copy and open lift above the header, which is
 * content like any other and the one row a reader needs to keep the columns
 * straight, and the row copy drops onto its own row's top edge, into the band
 * of cell padding between that row's text and the one above it.
 *
 * Mostly nothing in the table is pinned while the rest of it scrolls. Holding
 * the first column still reads well until the first column is wide, and then
 * it is most of the width and there is nowhere left for the columns it was
 * supposed to be identifying. The exception is a table of more than a few
 * rows in a block under its fit (`narrow` "scroll"): its first column names
 * the rows, held to two in five of the block at most, and a row only reads
 * while its name stays in view.
 */
export const MarkdownTable = ({
  children,
  columns,
  expandable = true,
  hasBars = false,
  isPictures = false,
  narrow,
  stack,
}: {
  children?: ReactNode;
  /**
   * How many columns the table has, which sets how far past the prose
   * measure it may grow (`--table-columns` in globals.css). Without it, the
   * whole room.
   */
  columns?: number;
  /** False inside Quick Look, which is already this table with room. */
  expandable?: boolean;
  /** Whether to show the bars `rehypeTableShape` measured beside its amounts. */
  hasBars?: boolean;
  /** Whether every body cell is a picture alone, which takes columns of one width. */
  isPictures?: boolean;
  /**
   * What a table does in a block narrower than `fit` rem, the narrowest it
   * reads well in: one record per row, or scroll with its first column held.
   * See `tableShape`.
   */
  narrow?: { fit: number; shape: "records" | "scroll" };
  /** An options block's table, which turns into one record per option in a narrow column. */
  stack?: "options";
}) => {
  const streamBlockFade = useStreamBlockFade();
  const frameRef = useRef<HTMLDivElement>(null);
  const rowCopyRef = useRef<HTMLSpanElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  // The row control is one element moved between rows, so its "copied" state
  // has to be cleared when it lands on a different one -- a check left over
  // from the row above reads as a copy that never happened.
  const copiedTimer = useRef<number>(undefined);
  // Frozen while its menu is open, or the pointer moving to that menu would
  // take the control out from under it. Controlled rather than left to Radix,
  // which is also what lets the freeze read it.
  const [rowMenuOpen, setRowMenuOpen] = useState(false);
  const lookId = useId();
  const setLookAt = useSetAtom(lookAtAtom);
  // The toolbar has to stay up while the menu it opened is, and neither hover
  // nor `:focus-within` still holds: the pointer is over portalled content and
  // so is the focus. The trigger's own `data-state` cannot answer it either --
  // it is wrapped in a tooltip, and the two primitives write that attribute to
  // the same element, so the tooltip's "closed" is what lands.
  const [menuOpen, setMenuOpen] = useState(false);

  const element = () => frameRef.current?.querySelector("table") ?? null;

  /**
   * The trailing end of what the frame can show, and the room left beside it.
   *
   * A table that scrolls is cut off at the frame; one narrower than the frame
   * ends where its own content does, which is what the room is measured from.
   * `clientWidth` rather than the frame's box, so a scrollbar does not put a
   * control under one.
   */
  const trailing = (frame: HTMLElement) => {
    const table = element();
    const scrollable = frame.scrollWidth - frame.clientWidth > 1;
    const tableEnd = table
      ? table.offsetLeft - frame.offsetLeft + table.offsetWidth
      : frame.clientWidth;
    const visible = scrollable
      ? frame.clientWidth
      : Math.min(frame.clientWidth, tableEnd);
    return {
      edge: frame.offsetLeft + visible,
      room: frame.clientWidth - visible,
    };
  };

  /**
   * Where the toolbar goes: inside the table's top right, ending where the
   * visible part of the table ends and standing just above the header, as a
   * code block's and a diagram's controls stand inside their top right.
   */
  const measureToolbar = (frame: HTMLElement) => ({
    left: `${trailing(frame).edge}px`,
    top: `${offsetTop(element()) ?? 0}px`,
  });

  const placeToolbar = (
    toolbar: HTMLElement,
    { left, top }: ReturnType<typeof measureToolbar>,
  ) => {
    setStyle(toolbar, "top", top);
    setStyle(toolbar, "left", left);
  };

  /**
   * Puts the row copy beside the table where the transcript has room for it,
   * and back over the table's trailing edge where it does not.
   *
   * The button inside is what is measured, not the chip: the chip carries the
   * gap as padding when it stands outside, so measuring it would widen the
   * check by the very gap being checked for.
   */
  const placeRowCopy = (chip: HTMLElement, frame: HTMLElement) => {
    const { edge, room } = trailing(frame);
    const button = chip.querySelector(".markdown-table-control");
    const width = button instanceof HTMLElement ? button.offsetWidth : 0;
    const outside = width > 0 && room >= width + CONTROL_GAP;
    setFlag(chip, "data-outside", outside);
    setStyle(chip, "left", `${outside ? edge : edge - 4}px`);
  };

  // Attributes and inline styles rather than state: a scroll handler that
  // re-renders every table in the transcript is the one thing a transcript
  // cannot afford, and nothing about this edge is React's to know.
  //
  // Reads first, writes second, with the split handed to the queue so a
  // document's worth of tables costs one layout between them. See `wake`.
  const measure = () => {
    const frame = frameRef.current;
    if (!frame) {
      return;
    }
    const behind = frame.scrollWidth - frame.clientWidth - frame.scrollLeft;
    const scrolledFromStart = frame.scrollLeft > 1;
    const moreToCome = behind > 1;

    // Hung off the table's top edge at the trailing end of what is visible.
    const toolbar = toolbarRef.current;
    const placement = toolbar ? measureToolbar(frame) : undefined;

    return () => {
      setFlag(frame, "data-scroll-start", scrolledFromStart);
      setFlag(frame, "data-scroll-end", moreToCome);
      if (toolbar && placement) {
        placeToolbar(toolbar, placement);
      }
    };
  };

  // The queue's handle on this table; see `Waker`.
  const measureRef = useRef<Measure>(undefined);

  // After every render, which is what catches the table growing a column at a
  // time while it streams: the frame is already at its cap by then, so its own
  // size never changes.
  //
  // The observers below watch the table too and would in principle cover this,
  // but they cannot be the only thing that does. A `ResizeObserver` that never
  // delivers leaves every control unplaced rather than merely stale, and there
  // are environments where it does not deliver -- so the measurement stays on
  // the render path, and the cost of it being there is paid down by writing
  // only what moved. See `setStyle`.
  useEffect(() => {
    measureRef.current = measure;
    wake(measureRef);
  });

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) {
      return;
    }

    const run = () => {
      wake(measureRef);
    };

    frame.addEventListener("scroll", run, { passive: true });

    // Everything the controls are placed from, watched rather than measured on
    // the render path: the frame and the transcript for the room either side,
    // and the table itself, whose size is what moves while it streams a column
    // at a time -- by which point the frame is at its cap and stops changing at
    // all. The observer's first delivery is what places them to begin with.
    const observer = new ResizeObserver(run);
    observer.observe(frame);
    const table = frame.querySelector("table");
    if (table) {
      observer.observe(table);
    }
    const transcript = transcriptOf(frame);
    if (transcript) {
      observer.observe(transcript);
    }

    return () => {
      sleep(measureRef);
      frame.removeEventListener("scroll", run);
      observer.disconnect();
      window.clearTimeout(copiedTimer.current);
    };
  }, []);

  /**
   * Offers Open while the pointer or the keyboard is on the block, and only on
   * a table the chat cuts off. Asked then rather than on every measurement,
   * since finding the table's own width costs a layout.
   */
  const offerOpen = () => {
    const frame = frameRef.current;
    const table = element();
    const toolbar = toolbarRef.current;
    if (expandable && frame && table && toolbar) {
      setFlag(toolbar, "data-cut-off", isCutOff(frame, table));
    }
  };

  const copyTable = (format: TableCopyFormat) => {
    const table = element();
    if (table) {
      copy(tableRows(readTableContents(table)), format);
    }
  };

  const clearCopied = (chip: HTMLElement) => {
    window.clearTimeout(copiedTimer.current);
    delete chip.dataset.copied;
  };
  /**
   * Moves the row control to whichever row the pointer is over.
   *
   * By hand for the same reason the scroll edge is: hovering a row would
   * otherwise re-render the whole table, and during a stream that is every row
   * of every table on screen.
   *
   * Only a row moves it. A pointer that is inside the block but on no row --
   * the gutter beside the table, where the control stands whenever there is
   * room for it, or the header above -- leaves it where it is, which is what
   * makes it reachable: the control sits at the top of its row, so reaching for
   * it from the middle of one crosses ground that belongs to no row at all.
   * Leaving the block is what takes it away, and that is `mouseleave`'s to say.
   */
  const trackRow = (event: React.MouseEvent<HTMLDivElement>) => {
    const chip = rowCopyRef.current;
    const frame = frameRef.current;
    if (!chip || !frame || !(event.target instanceof Element)) {
      return;
    }
    if (rowMenuOpen || chip.contains(event.target)) {
      return;
    }
    const row = event.target.closest("tbody tr");
    if (!(row instanceof HTMLTableRowElement)) {
      return;
    }
    if (chip.dataset.row !== String(row.rowIndex)) {
      clearCopied(chip);
    }
    chip.dataset.row = String(row.rowIndex);
    setStyle(chip, "top", `${offsetTop(row) ?? 0}px`);
    placeRowCopy(chip, frame);
    chip.dataset.visible = "";
  };

  const hideRowControl = () => {
    const chip = rowCopyRef.current;
    if (chip && !rowMenuOpen) {
      delete chip.dataset.visible;
    }
  };

  const copyRow = (format: TableCopyFormat) => {
    const chip = rowCopyRef.current;
    const table = element();
    const row = table?.rows[Number(chip?.dataset.row ?? "-1")];
    if (!chip || !table || !row) {
      return;
    }
    const values = [...row.cells].map((cell) => cell.textContent.trim());
    // Markdown and CSV both carry their column names as part of the format --
    // a pipe table without a header row is not a table at all, and would come
    // out with this row's values standing in as the headings. A plain copy is
    // the row itself, since it is going next to rows that already have them.
    const { head } = readTableContents(table);
    copy(
      format === "table" || head.length === 0 ? [values] : [head, values],
      format,
    );
    clearCopied(chip);
    chip.dataset.copied = "";
    copiedTimer.current = window.setTimeout(() => {
      delete chip.dataset.copied;
    }, COPIED_MS);
  };

  return (
    <div
      className="markdown-table-row"
      data-stream-block={streamBlockFade}
      onFocus={offerOpen}
      onMouseEnter={offerOpen}
      onMouseLeave={hideRowControl}
      onMouseMove={trackRow}
    >
      <div className="markdown-table-room">
        <div
          className="markdown-table-frame scrollbar-thin scrollbar-color"
          data-fit={narrow?.fit}
          ref={frameRef}
        >
          <span aria-hidden className="markdown-table-fade" data-edge="start" />
          <span aria-hidden className="markdown-table-lead" />
          <table
            data-bars={hasBars || undefined}
            data-narrow={narrow?.shape}
            data-pictures={isPictures || undefined}
            data-stack={stack}
            style={
              columns === undefined
                ? undefined
                : // A custom property, which CSSProperties does not name.
                  ({ "--table-columns": columns } as CSSProperties)
            }
          >
            {children}
          </table>
          <span aria-hidden className="markdown-table-fade" data-edge="end" />
        </div>
      </div>

      <div
        className="markdown-table-toolbar"
        data-menu-open={menuOpen}
        ref={toolbarRef}
      >
        {expandable && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                aria-label="Open table"
                className="markdown-table-control markdown-table-open"
                onClick={() => {
                  const table = element();
                  setLookAt({
                    content: {
                      id: lookId,
                      title: "Table",
                      ...(table ? { width: naturalWidth(table) } : {}),
                    },
                    kind: "content",
                  });
                }}
                type="button"
              >
                <ArrowsOutSimpleIcon size={12} />
              </button>
            </TooltipTrigger>
            <TooltipContent>Open table</TooltipContent>
          </Tooltip>
        )}

        <DropdownMenu onOpenChange={setMenuOpen} open={menuOpen}>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger
                aria-label="Copy table"
                className="markdown-table-control"
              >
                <CopyIcon size={12} />
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>Copy table</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onSelect={() => {
                copyTable("table");
              }}
            >
              Copy table
            </DropdownMenuItem>
            {TABLE_COPY_ALTERNATES.map(({ format, label }) => (
              <DropdownMenuItem
                key={format}
                onSelect={() => {
                  copyTable(format);
                }}
              >
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* The same three formats the whole table offers, since a row is worth
          taking away in the same shapes. Both icons are drawn and CSS picks
          one, so reporting a copy costs no render. */}
      <span className="markdown-table-row-copy" ref={rowCopyRef}>
        <DropdownMenu onOpenChange={setRowMenuOpen} open={rowMenuOpen}>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger
                aria-label="Copy row"
                className="markdown-table-control"
              >
                <CopyIcon className="markdown-table-idle" size={12} />
                <CheckIcon className="markdown-table-copied" size={12} />
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent>Copy row</TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onSelect={() => {
                copyRow("table");
              }}
            >
              Copy row
            </DropdownMenuItem>
            {TABLE_COPY_ALTERNATES.map(({ format, label }) => (
              <DropdownMenuItem
                key={format}
                onSelect={() => {
                  copyRow(format);
                }}
              >
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </span>

      {expandable && (
        <LookedAtContent id={lookId}>
          <MarkdownTable
            expandable={false}
            hasBars={hasBars}
            narrow={narrow}
            stack={stack}
          >
            {children}
          </MarkdownTable>
        </LookedAtContent>
      )}
    </div>
  );
};
