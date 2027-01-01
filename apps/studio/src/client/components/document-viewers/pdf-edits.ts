import { rpcClient } from "@/client/rpc/client";

import { bytesVersion } from "./bytes-version";

/** How long a finished edit waits for the next before the edits are kept. */
const KEEP_AFTER_MS = 300;

/** A file as the person edited it, and the version of it they edited. */
export type EditedPdf = {
  baseVersion: string;
  data: Uint8Array<ArrayBuffer>;
};

export type PdfEditsState = { isEdited: boolean; isSaving: boolean };

/**
 * What the person did to one open PDF, from the first change to Save or
 * Discard. The file is written only by `save`, and only over the version that
 * was edited. Until then the edited file is kept on this computer
 * (`files.keepUnsavedEdits`) as each edit is finished, for the next time the
 * file is opened.
 */
export function createPdfEdits({
  hostPath: openedAt,
  onState,
}: {
  hostPath: string;
  onState: (state: PdfEditsState) => void;
}) {
  let hostPath = openedAt;
  /** The document on screen; null until one is. */
  let shown: null | {
    baseVersion: string;
    read: () => Promise<Uint8Array>;
  } = null;
  let state: PdfEditsState = { isEdited: false, isSaving: false };
  /** Counts the edits, to tell one made while the document was being read. */
  let edits = 0;
  let keptEdits = 0;
  let keepFailed = false;
  /** Flushes under way that may find a field still being typed in. */
  let flushes = 0;
  let isTyping = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Every read and write of the edits, in order. */
  let queue: Promise<unknown> = Promise.resolve();

  const setState = (next: Partial<PdfEditsState>) => {
    state = { ...state, ...next };
    onState(state);
  };
  const inOrder = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work);
    queue = run.catch(() => {
      // Whoever asked hears of it, and what is behind it still runs.
    });
    return run;
  };
  const drop = () => rpcClient.files.dropUnsavedEdits.call({ path: hostPath });
  const readShown = async (): Promise<EditedPdf | null> =>
    shown && {
      baseVersion: shown.baseVersion,
      data: new Uint8Array(await shown.read()),
    };

  const hasUnkept = () => state.isEdited && edits !== keptEdits;

  /** Keeps the edits made since they were last kept. Answers the edited file, or null where nothing differs from the file on disk. */
  const keepNow = async () => {
    const at = edits;
    const edited = state.isEdited ? await readShown() : null;
    if (!edited) {
      return null;
    }
    if ((await bytesVersion(edited.data)) === edited.baseVersion) {
      await drop();
      if (edits === at) {
        setState({ isEdited: false });
      }
      return null;
    }
    if (at > keptEdits) {
      await rpcClient.files.keepUnsavedEdits.call({
        baseVersion: edited.baseVersion,
        data: new Blob([edited.data]),
        path: hostPath,
      });
      keptEdits = at;
    }
    return edited;
  };

  const keepInOrder = () => {
    clearTimeout(timer);
    return inOrder(async () => {
      try {
        const edited = await keepNow();
        keepFailed = false;
        return edited;
      } catch (error) {
        keepFailed = true;
        throw error;
      }
    });
  };

  // Reading the document finishes a field still being typed in, so that
  // waits until the person has left the field.
  const keepSoon = () => {
    clearTimeout(timer);
    if (isTyping || edits === keptEdits) {
      return;
    }
    timer = setTimeout(() => {
      void keepInOrder().catch(() => {
        // Tried again with the next edit, and on leaving.
      });
    }, KEEP_AFTER_MS);
  };

  return {
    /** The version of the file the edits are to. */
    baseVersion: () => shown?.baseVersion,
    /** The file as it is on screen, or null while that is the file on disk. */
    copy: () => inOrder(async () => (state.isEdited ? readShown() : null)),
    /** Lets the edits go. Answers them, to be kept again if the person asks. */
    discard: () =>
      inOrder(async () => {
        clearTimeout(timer);
        const edited = await readShown();
        await drop();
        keptEdits = edits;
        setState({ isEdited: false });
        return edited;
      }),
    /** The person changed the document. */
    edited: () => {
      edits += 1;
      if (!state.isEdited) {
        setState({ isEdited: true });
      }
      keepSoon();
    },
    /** Keeps the edits, and answers either way: `isUnkept` tells whether it could. */
    flush: async () => {
      const isOpenEnded = isTyping || state.isEdited;
      flushes += isOpenEnded ? 1 : 0;
      try {
        await keepInOrder();
        // Reading the document finished a field still being typed in.
        if (hasUnkept()) {
          await keepInOrder();
        }
      } catch {
        // `hasFailed` says so.
      } finally {
        flushes -= isOpenEnded ? 1 : 0;
      }
    },
    /** The document on screen is to be opened again, from the file or from edits kept. */
    forget: () => {
      clearTimeout(timer);
      shown = null;
      setState({ isEdited: false });
    },
    /** Whether the edits could not be kept the last time that was tried. */
    hasFailed: () => keepFailed,
    isEdited: () => state.isEdited,
    /** Whether there are edits that neither the file nor the kept copy has, or may be until a flush under way is done. */
    isUnkept: () => flushes > 0 || hasUnkept(),
    /** Keeps every edit so far, a field still being typed in included. */
    keep: keepInOrder,
    /** Lets edits that could not be kept go with the document. */
    letGo: () => {
      clearTimeout(timer);
      setState({ isEdited: false });
    },
    /** The file was renamed or moved, and its edits go with it. */
    moveTo: (path: string) => {
      if (path === hostPath) {
        return;
      }
      void inOrder(async () => {
        if (state.isEdited) {
          await drop();
        }
        hostPath = path;
        keptEdits = -1;
        await keepNow();
      }).catch(() => {
        // Kept again with the next edit, and on leaving.
      });
    },
    /** Writes the edits to the file, unless something else has written it since: then "changed", and nothing is written. */
    save: () =>
      inOrder(async (): Promise<"changed" | "saved"> => {
        clearTimeout(timer);
        const at = edits;
        setState({ isSaving: true });
        try {
          const edited = await readShown();
          if (!shown || !edited) {
            return "saved";
          }
          const written = await writePdf(hostPath, edited);
          if (!written.ok) {
            return "changed";
          }
          shown = { ...shown, baseVersion: written.version };
          if (edits === at) {
            setState({ isEdited: false });
          }
          return "saved";
        } finally {
          setState({ isSaving: false });
        }
      }),
    /** Settles once what was asked for so far is done. */
    settled: () => queue,
    /** Another document is on screen, with the edits kept from before where there were any. */
    show: (document: {
      baseVersion: string;
      isEdited: boolean;
      read: () => Promise<Uint8Array>;
    }) => {
      shown = document;
      edits = 0;
      keptEdits = 0;
      setState({ isEdited: document.isEdited });
    },
    /** Whether a field is being typed in. */
    typing: (typing: boolean) => {
      isTyping = typing;
      keepSoon();
    },
  };
}

export type PdfEdits = ReturnType<typeof createPdfEdits>;

/** Writes an edited PDF over the version it was made from, and lets the kept copy go. */
export async function writePdf(path: string, edited: EditedPdf) {
  const written = await rpcClient.files.writeBytes.call({
    baseVersion: edited.baseVersion,
    data: new Blob([edited.data]),
    path,
  });
  if (written.ok) {
    await rpcClient.files.dropUnsavedEdits.call({ path });
  }
  return written;
}
