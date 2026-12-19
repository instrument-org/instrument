import {
  createSaveQueue,
  flushOnLeave,
  type SaveStatus,
} from "@/client/lib/live-file";
import { rpcClient } from "@/client/rpc/client";
import { getSheetsWasmModule } from "@extend-ai/react-xlsx/internal";

import { readBaseline, type SaveBaseline, saveWorkbook } from "./xlsx-save";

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

export type XlsxSaveState =
  | { status: SaveStatus }
  /** The last edit needs the engine's rebuild, which would lose these. */
  | { loses: string[]; status: "refused" }
  /** The last edit changes this protected sheet where Excel would not allow it. */
  | { sheet: string; status: "protected" };

/**
 * One open workbook's saves: each edit (a new revision of the viewer's
 * workbook) saves once editing rests, as the other live editors do, and a
 * save writes only when the file on disk is still the version opened. A file
 * something else wrote is opened again by the caller, with whatever was not
 * yet saved given up.
 */
export function createXlsxEditSession({
  hostPath,
  onChangedOnDisk,
  onState,
  original,
  readEdited,
  version,
}: {
  hostPath: string;
  /** The file on disk is no longer the version this session opened or saved. */
  onChangedOnDisk: () => void;
  onState: (state: XlsxSaveState) => void;
  /** The file's bytes as they were opened. */
  original: Uint8Array;
  /** The viewer's workbook as it stands, as the engine saves it. */
  readEdited: () => Promise<null | Uint8Array>;
  version: string;
}) {
  let disk = version;
  let baseline: null | Promise<SaveBaseline> = null;
  let destroyed = false;
  let changedOnDisk = false;
  // The workbook as of the latest edit, read as the edit is made: the
  // viewer reads it through its worker, which is gone once the viewer
  // unmounts, and reading after that starts a worker nothing stops.
  let latest: null | Promise<null | Uint8Array> = null;

  const saves = createSaveQueue({
    label: "xlsx editor",
    onStatus: (status) => {
      onState({ status });
    },
    save,
  });

  async function save() {
    if (changedOnDisk) {
      return;
    }
    const edited = await (latest ?? readEdited()).catch(() => readEdited());
    if (!edited) {
      onState({ status: "saved" });
      return;
    }
    const engine = await getSheetsWasmModule();
    baseline ??= readBaseline(engine, original);
    const result = await saveWorkbook(engine, await baseline, edited);
    if (result.kind === "refused") {
      onState({ loses: result.loses, status: "refused" });
      return;
    }
    if (result.kind === "protected") {
      onState({ sheet: result.sheet, status: "protected" });
      return;
    }
    const next = await bytesVersion(result.bytes);
    if (next === disk) {
      onState({ status: "saved" });
      return;
    }
    onState({ status: "saving" });
    const written = await rpcClient.files.writeBytes.call({
      baseVersion: disk,
      data: new Blob([result.bytes.slice()]),
      path: hostPath,
    });
    if (!written.ok) {
      changedOnDisk = true;
      onChangedOnDisk();
      return;
    }
    disk = written.version;
    onState({ status: "saved" });
  }

  /** The file changed on disk (or may have): a version not this session's own is someone else's write. */
  const pull = () => {
    if (destroyed || changedOnDisk) {
      return;
    }
    saves.pull(async () => {
      const now = await rpcClient.files.bytesVersion.call({ path: hostPath });
      if (now !== disk && !changedOnDisk) {
        changedOnDisk = true;
        saves.cancel();
        onChangedOnDisk();
      }
    });
  };

  const stopFlushOnLeave = flushOnLeave(saves.flush);

  return {
    /** Saves what is unsaved, then stops. */
    destroy: async () => {
      if (destroyed) {
        return;
      }
      stopFlushOnLeave();
      await saves.flush();
      destroyed = true;
      saves.cancel();
    },
    /** The workbook was edited: save it once editing rests. */
    edited: () => {
      if (!destroyed && !changedOnDisk) {
        latest = readEdited();
        latest.catch(() => undefined);
        saves.schedule();
      }
    },
    flush: saves.flush,
    pull,
    /** Saves again now, after a save that failed. */
    retrySave: () => {
      saves.schedule(0);
    },
  };
}

export type XlsxEditSession = ReturnType<typeof createXlsxEditSession>;
