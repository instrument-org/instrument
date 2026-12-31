import {
  createSaveQueue,
  flushOnLeave,
  type SaveStatus,
} from "@/client/lib/live-file";
import { rpcClient } from "@/client/rpc/client";
import { getSheetsWasmModule } from "@extend-ai/react-xlsx/internal";

import {
  carryEdit,
  readBaseline,
  type SaveBaseline,
  saveWorkbook,
  type WorkbookSave,
} from "./xlsx-save";

/**
 * The version of a file's bytes as the main process names it
 * (`bytesVersionOf` in the files routes): the first 16 hex digits of their
 * SHA-1.
 */
export async function bytesVersion(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-1", bytes.slice());
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  )
    .join("")
    .slice(0, 16);
}

/** Why a change was taken back out of the workbook. */
export type XlsxRefusal =
  | Extract<WorkbookSave, { kind: "protected" | "refused" }>
  /** The file, changed since by something else, has no place for it. */
  | { kind: "uncarried" };

/** The workbook as one edit left it. */
type Edit = {
  bytes: Promise<null | Uint8Array>;
  /** The session's own undo of a refused change. */
  isUndo: boolean;
};

/** How many times a save starts over from a file something else keeps writing. */
const WRITE_ATTEMPTS = 3;

/**
 * One open workbook's saves: each edit (a new revision of the viewer's
 * workbook) saves once editing rests, as the other live editors do, and a
 * save writes only over the version of the file this session knows.
 *
 * A save compares the whole workbook with the file as it was opened, so one
 * change that can't be saved (`refused`, `protected`) would stop every save
 * after it. The change is left out instead: the edits before it are saved as
 * they are, and those after it are carried onto the file cell by cell
 * (`carryEdit`). The view, which still shows the change, then catches up. The
 * viewer's own undo takes the change back while it is the last edit; its
 * history can't skip one under later edits, so past that the workbook is
 * opened again from the file.
 *
 * A file something else wrote is opened again too, with the edits not yet
 * saved carried onto it first.
 */
export function createXlsxEditSession({
  commitCell,
  hostPath: openedAt,
  onRefused,
  onReopen,
  onState,
  original,
  readDisk,
  readEdited,
  undo,
  version,
  whenIdle,
}: {
  /** Closes a cell open for typing, reporting what was typed in it as an edit. */
  commitCell: () => void;
  hostPath: string;
  /** Changes were left out of the file and are going from the view. */
  onRefused: (refusals: XlsxRefusal[]) => void;
  /** The view is to be opened again from the file, which has every edit that could be saved. */
  onReopen: (reason: { changedOnDisk: boolean }) => void;
  onState: (state: { isTold?: boolean; status: SaveStatus }) => void;
  /** The file's bytes as they were opened. */
  original: Uint8Array;
  readDisk: () => Promise<Uint8Array>;
  /** The viewer's workbook as it stands, as the engine saves it. */
  readEdited: () => Promise<null | Uint8Array>;
  /** Takes back the viewer's last edit, which reports it as an edit; false when it has none to take back. */
  undo: () => boolean;
  version: string;
  /** Settles once the view can change without losing what is being typed into a cell. */
  whenIdle: () => Promise<void>;
}) {
  let hostPath = openedAt;
  /** The file as this session last read or wrote it. */
  let disk = { bytes: original, version };
  let baseline: null | Promise<SaveBaseline> = null;
  let ending = false;
  let destroyed = false;
  /** Something else wrote the file, so a save can't start from `original`. */
  let changedOnDisk = false;
  /** The edits not on disk yet, oldest first. */
  let unsaved: Edit[] = [];
  /** The view as of the last edit a save took in; null while it is `original`. */
  let view: null | Uint8Array = null;
  /** The view shows what the file doesn't have, and how it catches up. */
  let behind: "reopen" | "undo" | null = null;
  let undoing = false;
  let catchingUp = false;

  const saves = createSaveQueue({
    label: "xlsx editor",
    onStatus: (status, _detail, isTold) => {
      onState({ isTold, status });
    },
    save,
  });

  /** Reads what something else wrote as the file edits are saved to. */
  async function takeInDisk() {
    const bytes = await readDisk();
    disk = { bytes, version: await bytesVersion(bytes) };
    changedOnDisk = true;
    behind = "reopen";
  }

  /** The file with these edits made to it, and what had to be left out. */
  async function fileWith(edits: { bytes: Uint8Array; isUndo: boolean }[]) {
    const engine = await getSheetsWasmModule();
    baseline ??= readBaseline(engine, original);
    const base = await baseline;
    const last = edits.at(-1);
    const refusals: XlsxRefusal[] = [];
    if (!last) {
      return { behind, bytes: disk.bytes, refusals };
    }
    const whole = changedOnDisk
      ? undefined
      : await saveWorkbook(engine, base, last.bytes);
    if (whole && "bytes" in whole) {
      return { behind: null, bytes: whole.bytes, refusals };
    }
    let next = behind;
    let bytes = disk.bytes;
    let before = view ?? base.rebuiltBytes;
    for (const edit of edits) {
      if (!changedOnDisk && (next === null || edit.isUndo)) {
        const result =
          whole && edit === last
            ? whole
            : await saveWorkbook(engine, base, edit.bytes);
        if ("bytes" in result) {
          bytes = result.bytes;
          next = null;
        } else if (edit.isUndo) {
          // The undo took back some other edit, which is still in the file
          // and comes back with it.
          next = "reopen";
        } else {
          refusals.push(result);
          next = edit === last ? "undo" : "reopen";
        }
      } else if (!edit.isUndo) {
        next = "reopen";
        const result = await carryEdit(engine, bytes, {
          after: edit.bytes,
          before,
          defaultStyle: base.defaultStyle,
          onlyUnchanged: changedOnDisk,
        });
        if ("bytes" in result) {
          bytes = result.bytes;
        } else if (result.kind === "not-cells") {
          // Most often the workbook can't be saved with it either way, and
          // that says more than the file having changed.
          const alone = await saveWorkbook(engine, base, edit.bytes);
          refusals.push("bytes" in alone ? { kind: "uncarried" } : alone);
        } else {
          refusals.push(result);
        }
      }
      before = edit.bytes;
    }
    return { behind: next, bytes, refusals };
  }

  async function save() {
    const taken = [...unsaved];
    const edits: { bytes: Uint8Array; isUndo: boolean }[] = [];
    for (const [index, { bytes, isUndo }] of taken.entries()) {
      const read = await bytes.catch(() =>
        // The next edit's workbook has this one's changes in it too.
        index === taken.length - 1 ? readEdited() : null,
      );
      if (read) {
        edits.push({ bytes: read, isUndo });
      }
    }
    for (let attempt = 1; ; attempt++) {
      const file = await fileWith(edits);
      const next = await bytesVersion(file.bytes);
      if (next !== disk.version) {
        onState({ status: "saving" });
        const written = await rpcClient.files.writeBytes.call({
          baseVersion: disk.version,
          data: new Blob([file.bytes.slice()]),
          path: hostPath,
        });
        if (!written.ok) {
          if (attempt === WRITE_ATTEMPTS) {
            throw new Error("The file kept changing on disk");
          }
          await takeInDisk();
          continue;
        }
        disk = { bytes: file.bytes, version: written.version };
      }
      unsaved = unsaved.slice(taken.length);
      view = edits.at(-1)?.bytes ?? view;
      behind = file.behind;
      if (file.refusals.length > 0) {
        onRefused(file.refusals);
      }
      break;
    }
    if (unsaved.length === 0) {
      onState({ status: "saved" });
    }
    if (behind) {
      void catchUp();
    }
  }

  /** Has the view show what the file has, once nothing is being typed and every edit is saved. */
  async function catchUp() {
    if (catchingUp) {
      return;
    }
    catchingUp = true;
    await whenIdle();
    catchingUp = false;
    // An edit made meanwhile is saved first, and its save asks again.
    if (ending || !behind || unsaved.length > 0) {
      return;
    }
    if (behind === "undo") {
      undoing = true;
      const undone = undo();
      if (undone) {
        return;
      }
      undoing = false;
    }
    onReopen({ changedOnDisk });
  }

  /** The file changed on disk (or may have): a version not this session's own is someone else's write. */
  const pull = () => {
    if (destroyed) {
      return;
    }
    saves.pull(async () => {
      const now = await rpcClient.files.bytesVersion.call({ path: hostPath });
      if (now !== disk.version) {
        await takeInDisk();
        await save();
      }
    });
  };

  const flush: typeof saves.flush = (how) => {
    commitCell();
    return saves.flush(how);
  };
  const stopFlushOnLeave = flushOnLeave(flush);

  return {
    /** Saves what is unsaved, then stops. */
    destroy: async () => {
      if (destroyed) {
        return;
      }
      ending = true;
      stopFlushOnLeave();
      await saves.flush({ isLast: true });
      destroyed = true;
      saves.cancel();
    },
    /** The workbook was edited: save it once editing rests. */
    edited: () => {
      if (destroyed) {
        return;
      }
      // Read as the edit is made: the viewer reads it through its worker,
      // which is gone once the viewer unmounts, and reading after that
      // starts a worker nothing stops.
      const bytes = readEdited();
      bytes.catch(() => undefined);
      unsaved.push({ bytes, isUndo: undoing });
      undoing = false;
      saves.schedule();
    },
    discard: saves.discard,
    flush,
    hasFailed: saves.hasFailed,
    isUnsaved: saves.isUnsaved,
    /** The file was renamed or moved: it goes on being edited, as it stands, at its new path. */
    moveTo: (next: string) => {
      if (next !== hostPath) {
        hostPath = next;
        saves.moved();
      }
    },
    pull,
    /** Saves again now, after a save that failed. */
    retrySave: () => {
      saves.schedule(0);
    },
  };
}

export type XlsxEditSession = ReturnType<typeof createXlsxEditSession>;
