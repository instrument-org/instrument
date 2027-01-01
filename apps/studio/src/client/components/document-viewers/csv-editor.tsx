import { aboutFile, fileLine } from "@/client/components/toast-leads";
import { displayLocale } from "@/client/lib/display-locale";
import {
  ReadOnlyNote,
  UNSAVEABLE_TEXT_NOTE,
} from "@/client/components/read-only-note";
import { SaveFailedPill } from "@/client/components/save-failed-pill";
import { WindowContext } from "@/client/components/window/context";
import {
  linesLabel,
  numbered,
  useAskRevealer,
  useFileAsks,
} from "@/client/components/window/staged-asks";
import { useAskCard } from "@/client/components/window/use-ask-card";
import {
  AGENT_FLASH_MS,
  createSaveQueue,
  flushOnLeave,
  type SaveStatus,
  useOpenedFile,
  usePullOnDiskChange,
  useSessionOnFile,
} from "@/client/lib/live-file";
import { rpcClient } from "@/client/rpc/client";
import { type ReferenceElement } from "@floating-ui/dom";
import {
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { useMarkUpdated } from "@/client/components/updated-note";
import { toast } from "@/client/lib/toast";

import { FileLoading } from "../file-loading";
import { markdownCell } from "./ask-selection-context";
import {
  applyEdit,
  changedCells,
  columnNames,
  type CsvDocument,
  type CsvEdit,
  type CsvMoves,
  detectDelimiter,
  findEditedRows,
  findRows,
  inverseOf,
  lastLineOf,
  lineOf,
  movesOfEdit,
  movesOfWrite,
  parseCsv,
  refTo,
  refWithColumns,
  replayEdits,
  type ReplayNotes,
  widthOf,
} from "./csv-text";
import {
  type CellValue,
  DataGrid,
  type GridBlock,
  type GridColumn,
  type GridEditing,
} from "./data-grid";
import { inferAlignment } from "./grid-columns";

/**
 * The cell each staged ask on a table starts at, by the ask's id, as a row
 * and column of the data: kept past the table's own life, since the asks
 * outlive a tab switch that unmounts it.
 */
const cellOfAsk = new Map<string, { column: number; row: number }>();

/**
 * Past these a file opens read-only. Every edit reparses the whole file to
 * keep each field's place in it, which stays under a frame's worth of work
 * well past 50,000 rows and stops doing so somewhere beyond these.
 */
export const MAX_EDITABLE_ROWS = 100_000;
export const MAX_EDITABLE_LENGTH = 16 * 1024 * 1024;
/** Edits kept for undo. */
const UNDO_DEPTH = 100;

const NO_FLASH: ReadonlySet<string> = new Set();

/** The table each set of drawn rows was read from. */
const tableOfRows = new WeakMap<CellValue[][], CsvDocument>();

/** A pasted block: its values by row, and the record and column each row and column of it goes in, null past the end. */
interface PastedBlock {
  columns: (null | number)[];
  records: (null | number)[];
  values: string[][];
}

type CsvSession = ReturnType<typeof createCsvSession>;

declare global {
  interface Window {
    /** Each open table's session by path, for checks to drive in development. */
    __csvEditors?: Record<string, CsvSession>;
  }
}

/**
 * A delimited text file open as a table that can be edited in place, saved as
 * it is edited, and following the file as the agent writes it.
 *
 * A save is a splice: the fields that were edited change in the file and
 * nothing else does, so the file keeps its delimiter, its quoting, its line
 * endings, its byte-order mark and its trailing newline (see csv-text.ts).
 * An agent's write lands in place, keeping the scroll and the selection, and
 * lights up the cells it changed; edits not yet saved are made again on top
 * of it. A `hostPath` that changes is the file renamed or moved, and the table
 * goes on as it was.
 */
export function CsvEditor({
  filename,
  hostPath,
}: {
  filename: string;
  hostPath: string;
}) {
  const initial = useOpenedFile(hostPath);
  if (initial.error) {
    throw initial.error;
  }
  if (!initial.data) {
    return <FileLoading />;
  }
  return (
    <LiveTable filename={filename} hostPath={hostPath} initial={initial.data} />
  );
}

/**
 * A block of cells as a reader names it: its rows by the grid's numbers, and
 * its columns by name when it is not every column.
 */
function blockLabel(block: GridBlock, columns: GridColumn[], width: number) {
  const first = block.rows[0] ?? 0;
  const last = block.rows.at(-1) ?? first;
  const runs = block.rows.every((row, index) => row === first + index);
  const rows =
    block.rows.length === 1
      ? `row ${first + 1}`
      : runs
        ? `rows ${first + 1}-${last + 1}`
        : `${block.rows.length.toLocaleString(displayLocale)} rows`;
  if (block.columns.length === width) {
    return rows;
  }
  const names = block.columns.map(
    (column) => columns[column]?.name || `column ${column + 1}`,
  );
  return `${rows} · ${names.length > 3 ? `${names.length.toLocaleString(displayLocale)} columns` : names.join(", ")}`;
}

/**
 * One table's disk I/O: edits made to the text as splices, saves debounced
 * and version-checked, and the agent's writes read in with the unsaved edits
 * made again on top. Everything that touches the disk runs through one queue,
 * so a merge never interleaves with a save in flight.
 */
export function createCsvSession(options: {
  /** Closes a cell open for typing, writing what was typed in it. */
  commitCell: () => void;
  doc: CsvDocument;
  hostPath: string;
  initial: { content: string; version: string };
  /** The table changed; with the cells to light up when someone else changed them. */
  onChange: (doc: CsvDocument, flashed?: ReadonlySet<string>) => void;
  onNotes: (notes: ReplayNotes) => void;
  /** An undo or a redo was not made: a row it is for is gone or says something else. */
  onRefused: (step: "redo" | "undo") => void;
  onStatus: (status: SaveStatus, detail?: string, isTold?: boolean) => void;
  /** The file on disk turned out to be in an encoding the app only reads. */
  onUnsaveable: () => void;
}) {
  let { hostPath } = options;
  let disk = {
    text: options.initial.content,
    version: options.initial.version,
  };
  let local = options.doc;
  // The person's edits since the text on disk, restated against `local`'s
  // history so they can be made again on a version someone else wrote.
  let pending: CsvEdit[] = [];
  // Each entry is the edits that take one change back, in order.
  const undoStack: CsvEdit[][] = [];
  let redoStack: CsvEdit[][] = [];
  let destroyed = false;
  // What each version of the table became, and whether by the person's own
  // edit, for finding a row drawn from one.
  const next = new WeakMap<
    CsvDocument,
    { doc: CsvDocument; isOwn: boolean; moves: () => CsvMoves }
  >();

  const saves = createSaveQueue({
    label: "csv editor",
    onStatus: options.onStatus,
    save,
  });
  const scheduleSave = saves.schedule;

  async function save() {
    const text = local.text;
    if (text === disk.text) {
      pending = [];
      options.onStatus("saved");
      return;
    }
    options.onStatus("saving");
    const sent = pending.length;
    const result = await rpcClient.files.write.call({
      baseVersion: disk.version,
      content: text,
      path: hostPath,
    });
    if (result.ok) {
      disk = { text, version: result.version };
      pending = pending.slice(sent);
      options.onStatus("saved");
      // Edited while the write was in flight.
      if (!destroyed && local.text !== disk.text) {
        scheduleSave();
      }
      return;
    }
    // The file changed since it was last read. Make the edits again on top
    // of it, then save against the new version.
    mergeIn(result.content, result.version);
    scheduleSave(100);
  }

  function mergeIn(content: string, version: string) {
    const before = local;
    const theirs = parseCsv(content, local.delimiter);
    const replayed = replayEdits(theirs, pending);
    disk = { text: content, version };
    pending = replayed.edits;
    const after = replayed.doc;
    local = after;
    next.set(before, {
      doc: after,
      isOwn: false,
      moves: () => movesOfWrite(before, after),
    });
    options.onChange(after, changedCells(before, after));
    options.onNotes(replayed.notes);
    if (local.text !== disk.text) {
      scheduleSave();
    }
  }

  /** The file changed on disk (or may have): read it and take in what changed. */
  const pull = () => {
    if (destroyed) {
      return;
    }
    saves.pull(async () => {
      const result = await rpcClient.files.read.call({ path: hostPath });
      if (!result.saveable) {
        options.onUnsaveable();
        return;
      }
      // Our own save's echo.
      if (result.version === disk.version || result.content === disk.text) {
        return;
      }
      mergeIn(result.content, result.version);
    });
  };

  /**
   * Makes edits one after another, each on the table the one before it left:
   * the open table and its file take them all at `commit`, or none.
   */
  const startChange = () => {
    let doc = local;
    const made: { after: CsvDocument; before: CsvDocument; edit: CsvEdit }[] =
      [];
    return {
      /** Saves the edits; returns the ones that take them back, or null when nothing changed. */
      commit: () => {
        if (made.length === 0) {
          return null;
        }
        for (const { after, before, edit } of made) {
          next.set(before, {
            doc: after,
            isOwn: true,
            moves: () => movesOfEdit(edit),
          });
          pending.push(edit);
        }
        local = doc;
        options.onChange(local);
        scheduleSave();
        return made
          .map(({ after, before, edit }) => inverseOf(edit, before, after))
          .toReversed();
      },
      doc: () => doc,
      /** Reports whether the edit changed anything. */
      make: (edit: CsvEdit, notes: ReplayNotes) => {
        const applied = applyEdit(doc, edit, notes);
        if (!applied || applied.text === doc.text) {
          return false;
        }
        const before = doc;
        doc = parseCsv(applied.text, doc.delimiter);
        made.push({ after: doc, before, edit: applied.edit });
        return true;
      },
    };
  };

  /** Commits one of the person's changes, which can be undone. */
  const finishChange = (
    started: ReturnType<typeof startChange>,
    notes: ReplayNotes,
  ) => {
    const inverse = started.commit();
    options.onNotes(notes);
    if (inverse) {
      undoStack.push(inverse);
      if (undoStack.length > UNDO_DEPTH) {
        undoStack.shift();
      }
      redoStack = [];
    }
  };

  /** Sets cells, by record in `source`: the table as it was drawn when they were edited. */
  const setCells = (
    source: CsvDocument,
    changes: { column: number; record: number; value: string }[],
  ) => {
    write(source, { added: [], changes, rows: [] });
  };

  /**
   * Sets a block of cells, by record and column in `source`. Values past its
   * last row or column, where `records` or `columns` has null, go in rows and
   * columns added at the end, as many as it takes to fit those not blank.
   */
  const paste = (
    source: CsvDocument,
    { columns, records, values }: PastedBlock,
  ) => {
    const lastRow = values.findLastIndex((row) => row.some(Boolean));
    const lastColumn = values.reduce(
      (last, row) => Math.max(last, row.findLastIndex(Boolean)),
      -1,
    );
    const width = widthOf(source);
    const added: string[] = [];
    const places = columns.map((column, index) => {
      if (column !== null || index > lastColumn) {
        return column;
      }
      added.push(`Column ${widthOf(local) + added.length + 1}`);
      return width + added.length - 1;
    });
    const changes: { column: number; record: number; value: string }[] = [];
    const rows: string[][] = [];
    for (const [index, row] of values.entries()) {
      const record = records[index] ?? null;
      const cells = row.flatMap((value, across) => {
        const column = places[across] ?? null;
        return column === null ? [] : [{ column, value }];
      });
      if (record !== null) {
        changes.push(...cells.map((cell) => ({ ...cell, record })));
      } else if (index <= lastRow) {
        const fields = Array.from({ length: width + added.length }, () => "");
        for (const { column, value } of cells) {
          fields[column] = value;
        }
        rows.push(fields);
      }
    }
    write(source, { added, changes, rows });
  };

  /**
   * Sets cells as `setCells` does, with `added` new last columns by name, whose
   * cells come after `source`'s own, and new last rows of a value for each
   * column.
   */
  const write = (
    source: CsvDocument,
    {
      added,
      changes,
      rows,
    }: {
      added: string[];
      changes: { column: number; record: number; value: string }[];
      rows: string[][];
    },
  ) => {
    const refs = findRows(
      source,
      local,
      changes.map(({ record }) => record),
    );
    const notes: ReplayNotes = {
      byPosition: 0,
      keptYours: 0,
      lost: changes.filter(({ record }) => refs.get(record) === null).length,
    };
    const started = startChange();
    for (const name of added) {
      started.make({ kind: "addColumn", name }, notes);
    }
    const widened = started.doc();
    const columns = [...columnNames(source), ...added];
    const cells = changes.flatMap(({ column, record, value }) => {
      const ref = refs.get(record);
      return record < 0 || !ref
        ? []
        : [
            {
              before: source.values[record]?.[column] ?? "",
              column,
              ref:
                widened === local ? ref : refWithColumns(ref, local, widened),
              value,
            },
          ];
    });
    started.make({ cells, columns, kind: "cells" }, notes);
    if (rows.length > 0) {
      started.make({ columns, kind: "appendRows", rows }, notes);
    }
    finishChange(started, notes);
  };

  const step = (kind: "redo" | "undo") => {
    const [from, to] =
      kind === "undo" ? [undoStack, redoStack] : [redoStack, undoStack];
    const entry = from.pop();
    if (!entry) {
      return;
    }
    const notes: ReplayNotes = { byPosition: 0, keptYours: 0, lost: 0 };
    const started = startChange();
    const isMade = entry.every((made) => {
      const edit = findEditedRows(started.doc(), made);
      return edit !== null && started.make(edit, notes);
    });
    const inverse = isMade ? started.commit() : null;
    if (!inverse) {
      options.onRefused(kind);
      return;
    }
    to.push(inverse);
  };

  /**
   * Where rows and columns of one version of the table are in a later one, by
   * index into the rows and columns shown, null for one that is gone, and
   * whether only the person's own edits are between them.
   */
  const follow = (
    from: CsvDocument,
    to: CsvDocument,
    { columns, rows }: GridBlock,
  ) => {
    let doc = from;
    let columnsNow: (null | number)[] = columns;
    let records = rows.map((row) => from.rowRecords[row] ?? null);
    let isOwn = true;
    while (doc !== to) {
      const later = next.get(doc);
      if (!later) {
        return {
          columns: columns.map(() => null),
          isOwn: false,
          rows: rows.map(() => null),
        };
      }
      const moves = later.moves();
      columnsNow = columnsNow.map((at) =>
        at === null ? null : moves.column(at),
      );
      records = records.map((at) => (at === null ? null : moves.record(at)));
      isOwn &&= later.isOwn;
      doc = later.doc;
    }
    const rowOf = new Map(to.rowRecords.map((record, row) => [record, row]));
    return {
      columns: columnsNow,
      isOwn,
      rows: records.map((at) => (at === null ? null : (rowOf.get(at) ?? null))),
    };
  };

  const flush: typeof saves.flush = (how) => {
    options.commitCell();
    return saves.flush(how);
  };
  const stopFlushOnLeave = flushOnLeave(flush);

  return {
    apply: (edit: CsvEdit) => {
      const notes: ReplayNotes = { byPosition: 0, keptYours: 0, lost: 0 };
      const started = startChange();
      started.make(edit, notes);
      finishChange(started, notes);
    },
    /** Saves what is unsaved, then stops. */
    destroy: async () => {
      if (destroyed) {
        return;
      }
      stopFlushOnLeave();
      await flush({ isLast: true });
      destroyed = true;
      saves.cancel();
    },
    disk: () => disk,
    doc: () => local,
    discard: saves.discard,
    flush,
    hasFailed: saves.hasFailed,
    isUnsaved: saves.isUnsaved,
    follow,
    /** The file was renamed or moved: it goes on being edited, as it stands, at its new path. */
    moveTo: (path: string) => {
      if (path !== hostPath) {
        hostPath = path;
        saves.moved();
      }
    },
    /** Whether nothing is waiting to be written. */
    idle: async () => (await saves.idle()) && local.text === disk.text,
    paste,
    pull,
    /** Saves again now, after a save that failed. */
    retrySave: () => {
      scheduleSave(0);
    },
    redo: () => {
      step("redo");
    },
    setCells,
    undo: () => {
      step("undo");
    },
  };
}

// ---------------------------------------------------------------- session

function LiveTable({
  filename,
  hostPath,
  initial,
}: {
  filename: string;
  hostPath: string;
  initial: { content: string; saveable: boolean; version: string };
}) {
  const [doc, setDoc] = useState(() =>
    parseCsv(initial.content, detectDelimiter(filename, initial.content)),
  );
  const [flashed, setFlashed] = useState<ReadonlySet<string>>(NO_FLASH);
  const [session, setSession] = useState<CsvSession | null>(null);
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [unsaveable, setUnsaveable] = useState(!initial.saveable);
  const tooLarge = useMemo(() => readOnlyReason(doc), [doc]);
  const readOnly = unsaveable || tooLarge !== null;
  const appWindow = useContext(WindowContext);
  const { begin, card } = useAskCard(hostPath);
  // The asks staged on this file, each marked at the cell it starts at.
  const asks = useFileAsks(hostPath);
  const marks = new Map(
    numbered(asks).flatMap(({ ask, n }) => {
      const cell = cellOfAsk.get(ask.id);
      return cell ? [[`${cell.row}:${cell.column}`, n] as const] : [];
    }),
  );
  const revealRef = useRef<
    ((cell: { column: number; row: number }) => void) | null
  >(null);
  const commitCellRef = useRef<(() => void) | null>(null);
  useAskRevealer(hostPath, (id) => {
    const cell = cellOfAsk.get(id);
    if (cell) {
      revealRef.current?.(cell);
    }
  });

  useSessionOnFile(hostPath, session);
  const modifiedAt = usePullOnDiskChange(hostPath, session, {
    enabled: session !== null,
  });

  // Off the session's own deps, so saying the file was updated never starts
  // the editor over.
  const markUpdated = useMarkUpdated();
  const onUpdated = useEffectEvent(() => {
    markUpdated(modifiedAt);
  });

  const hostPathNow = useEffectEvent(() => hostPath);

  const startSession = useEffectEvent(() => {
    if (unsaveable || readOnlyReason(doc)) {
      return;
    }
    let flashTimer: ReturnType<typeof setTimeout> | undefined;
    const next = createCsvSession({
      commitCell: () => commitCellRef.current?.(),
      doc,
      hostPath,
      initial,
      onChange: (changed, cells) => {
        setDoc(changed);
        if (cells && cells.size > 0) {
          setFlashed(cells);
          onUpdated();
          clearTimeout(flashTimer);
          flashTimer = setTimeout(() => {
            setFlashed(NO_FLASH);
          }, AGENT_FLASH_MS);
        }
      },
      onNotes: (notes) => {
        reportNotes(notes, hostPathNow());
      },
      onRefused: (step) => {
        toast.error(
          step === "undo" ? "Couldn’t undo that" : "Couldn’t redo that",
          {
            description: "The row has changed since you edited it.",
            line: fileLine({ path: hostPathNow() }),
          },
        );
      },
      onUnsaveable: () => {
        setUnsaveable(true);
      },
      onStatus: (saveStatus, detail, isTold) => {
        setStatus(saveStatus);
        if (saveStatus === "error" && !isTold) {
          toast.error("Couldn’t save your changes", {
            cause: detail,
            line: fileLine({ path: hostPathNow() }),
          });
        }
      },
    });
    setSession(next);
    return () => {
      clearTimeout(flashTimer);
      void next.destroy();
    };
  });
  // The session is the file's for the component's life, wherever it moves.
  useEffect(() => startSession(), []);
  useEffect(() => {
    if (session && import.meta.env.DEV) {
      window.__csvEditors = { ...window.__csvEditors, [hostPath]: session };
    }
  }, [hostPath, session]);

  const width = widthOf(doc);
  const header = doc.values[doc.headerRecord] ?? [];
  const rows = useMemo(() => rowsOf(doc, width), [doc, width]);
  // Kept the same while the names and alignments are, so an edit to a cell
  // does not hand the grid new columns to measure.
  const nextColumns = Array.from(
    { length: width },
    (_, index): GridColumn => ({
      align: inferAlignment({ index, rows }),
      name: header[index] ?? "",
    }),
  );
  const [columns, setColumns] = useState(nextColumns);
  if (
    columns.length !== nextColumns.length ||
    columns.some(
      (column, index) =>
        column.name !== nextColumns.at(index)?.name ||
        column.align !== nextColumns.at(index)?.align,
    )
  ) {
    setColumns(nextColumns);
  }

  const editing: GridEditing | undefined =
    session && !readOnly
      ? {
          flashed,
          follow: (from, block) =>
            session.follow(tableOfRows.get(from) ?? doc, doc, block),
          onAddColumn: () => {
            session.apply({ kind: "addColumn", name: `Column ${width + 1}` });
          },
          // Rows are the ones on screen, found again in the session's table
          // by their text, in case the agent wrote since they were drawn.
          onChange: (changes) => {
            session.setCells(
              doc,
              changes.map(({ column, row, value }) => ({
                column,
                record: doc.rowRecords[row] ?? -1,
                value,
              })),
            );
          },
          onDeleteRows: (picked) => {
            session.apply({
              kind: "deleteRows",
              refs: picked.flatMap((row) => {
                const record = doc.rowRecords[row];
                return record === undefined ? [] : [refTo(doc, record)];
              }),
            });
          },
          onInsertRow: (row, where) => {
            const record = doc.rowRecords[row];
            if (record !== undefined) {
              session.apply({
                kind: "insertRow",
                ref: refTo(doc, record),
                where,
              });
            }
          },
          onPaste: ({ columns: into, rows: intoRows, values }) => {
            session.paste(doc, {
              columns: into,
              records: intoRows.map((row) =>
                row === null ? null : (doc.rowRecords[row] ?? null),
              ),
              values,
            });
          },
          onRedo: () => {
            session.redo();
          },
          onRenameColumn: (column, name) => {
            session.setCells(doc, [
              { column, record: doc.headerRecord, value: name },
            ]);
          },
          onUndo: () => {
            session.undo();
          },
        }
      : undefined;

  const ask = (block: GridBlock, reference: ReferenceElement) => {
    const { lines, quote } = quoteBlock(doc, block, columns);
    const first = { column: block.columns[0], row: block.rows[0] };
    begin({
      excerpt: quote,
      onStaged: (id) => {
        if (first.column !== undefined && first.row !== undefined) {
          cellOfAsk.set(id, { column: first.column, row: first.row });
        }
      },
      reference,
      target: [
        blockLabel(block, columns, width),
        ...(lines ? [linesLabel(lines)] : []),
      ].join(" · "),
    });
  };

  return (
    // The viewer's own column, positioned so the save failure can stand at
    // its foot over the grid.
    <div className="relative flex min-h-0 flex-1 flex-col">
      {unsaveable && <ReadOnlyNote>{UNSAVEABLE_TEXT_NOTE}</ReadOnlyNote>}
      <DataGrid
        columns={columns}
        commitCellRef={commitCellRef}
        editing={editing}
        marks={marks}
        note={tooLarge ?? undefined}
        onAsk={appWindow ? ask : undefined}
        revealRef={revealRef}
        rows={rows}
      />
      {status === "error" && (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex justify-center">
          <SaveFailedPill
            onRetry={() => {
              session?.retrySave();
            }}
          />
        </div>
      )}
      {card}
    </div>
  );
}

/**
 * A block of cells as the quote a question starts from: a small Markdown
 * table with the grid's row numbers and the column names, and the lines of
 * the file it covers when the rows run on from each other there.
 */
function quoteBlock(
  doc: CsvDocument,
  block: GridBlock,
  columns: GridColumn[],
): { lines?: [number, number]; quote: string } {
  const names = block.columns.map((column) => columns[column]?.name ?? "");
  const lines = [
    `| Row | ${names.map(markdownCell).join(" | ")} |`,
    `| --- | ${names.map(() => "---").join(" | ")} |`,
    ...block.rows.map((row) => {
      const values = doc.values[doc.rowRecords[row] ?? -1] ?? [];
      return `| ${row + 1} | ${block.columns.map((column) => markdownCell(values[column] ?? "")).join(" | ")} |`;
    }),
  ];
  const first = block.rows[0];
  const last = block.rows.at(-1);
  const runs =
    first !== undefined &&
    last !== undefined &&
    block.rows.every((row, index) => row === first + index);
  if (!runs) {
    return { quote: lines.join("\n") };
  }
  const firstRecord = doc.rowRecords[first] ?? 0;
  const lastRecord = doc.rowRecords[last] ?? 0;
  const from = lineOf(doc, firstRecord);
  const to = lastLineOf(
    doc,
    lastRecord,
    firstRecord === lastRecord ? from : lineOf(doc, lastRecord),
  );
  return { lines: [from, to], quote: lines.join("\n") };
}

/** Why a table too large to edit opens read-only, or null when it can be edited. */
function readOnlyReason(doc: CsvDocument) {
  if (
    doc.rowRecords.length > MAX_EDITABLE_ROWS ||
    doc.text.length > MAX_EDITABLE_LENGTH
  ) {
    return "too large to edit";
  }
  return null;
}

/** A table's rows as the grid draws them, each as wide as the widest. */
function rowsOf(doc: CsvDocument, width: number) {
  const rows = doc.rowRecords.map((record): CellValue[] => {
    const values = doc.values[record] ?? [];
    return values.length === width
      ? values
      : Array.from({ length: width }, (_, index) => values[index] ?? "");
  });
  tableOfRows.set(rows, doc);
  return rows;
}

function reportNotes(notes: ReplayNotes, hostPath: string) {
  const about = aboutFile({ path: hostPath });
  if (notes.keptYours > 0) {
    toast("Kept your version", {
      ...about,
      description:
        notes.keptYours === 1
          ? "Instrument also changed a cell you edited."
          : `Instrument also changed ${notes.keptYours} cells you edited.`,
    });
  }
  if (notes.byPosition > 0) {
    toast("Please check your edits", {
      ...about,
      description: "Instrument changed the rows or columns you edited.",
    });
  }
  if (notes.lost > 0) {
    toast("Some edits were not applied", {
      ...about,
      description:
        // copy: jeremy
        "Instrument removed or changed rows or columns you edited or deleted before your change was saved.",
    });
  }
}
