/**
 * The files open in this window's editors, for a close or a quit to ask
 * before changes that cannot be saved go with their editor. An editor saves as
 * the person types and again as it is left, so a file is still unsaved after
 * that only where its save fails or does not finish.
 */
import { LAST_SAVES_MS, type UnsavedFiles } from "@/shared/unsaved-files";
import { unique } from "radashi";

/** An editor open on a file, as a close and a quit see it. */
export interface OpenEditor {
  /** Lets the unsaved changes go: nothing tries to save them again unless the person edits on. */
  discard: () => void;
  /** Saves what is unsaved, a cell still being typed in included, and settles once that landed or failed. */
  flush: (options?: { isAsking?: boolean }) => Promise<unknown>;
  /** Whether the last save failed, where an unsaved file may be one still being saved. */
  hasFailed: () => boolean;
  hostPath: string;
  /** Whether anything in it is not on disk. */
  isUnsaved: () => boolean;
  /** The tab it is in, for one in a tab group. */
  tabId: string | undefined;
}

/**
 * How long a close waits on a save before it asks, so a disk that never
 * answers leads to the question and not to a close that never happens.
 */
const SAVE_WAIT_MS = 1500;

const editors = new Set<OpenEditor>();

/** Puts an editor on the list; returns the way to take it off. */
export function registerOpenEditor(editor: OpenEditor) {
  editors.add(editor);
  return () => {
    editors.delete(editor);
  };
}

/**
 * Saves the open editors, those in `tabIds` or all of them, and hands
 * `then` the ones still unsaved: at once where nothing is waiting to be
 * saved, else once each save has landed, failed or had `waitMs`. `settled`
 * is when the ones still under way then are done too.
 */
export function saveOpenEditors(
  tabIds: "all" | readonly string[],
  then: (unsaved: OpenEditor[], settled: Promise<unknown>) => void,
  waitMs = SAVE_WAIT_MS,
) {
  const saving = [...editors]
    .filter(
      ({ tabId }) =>
        tabIds === "all" || (tabId !== undefined && tabIds.includes(tabId)),
    )
    .map((editor) => ({ editor, saved: editor.flush({ isAsking: true }) }))
    .filter(({ editor }) => editor.isUnsaved());
  if (saving.length === 0) {
    then([], Promise.resolve());
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settled = Promise.allSettled(saving.map(({ saved }) => saved));
  void Promise.race([
    settled,
    new Promise((resolve) => {
      timer = setTimeout(resolve, waitMs);
    }),
  ]).then(() => {
    clearTimeout(timer);
    then(
      saving.flatMap(({ editor }) => (editor.isUnsaved() ? [editor] : [])),
      settled,
    );
  });
}

/** The files these unsaved editors are open on, each once. */
export function filesOf(unsaved: readonly OpenEditor[]): UnsavedFiles {
  return {
    areSavesUnderWay: unsaved.some((each) => !each.hasFailed()),
    paths: unique(unsaved.map(({ hostPath }) => hostPath)),
  };
}

/**
 * Answers main's question before a quit or a restart: the files still
 * unsaved, after saving them where `saves`, else as they stand.
 */
export function initUnsavedFiles() {
  window.api.onUnsavedFilesAsked?.(
    ({ saves }) =>
      new Promise((resolve) => {
        if (saves) {
          saveOpenEditors(
            "all",
            (unsaved) => {
              resolve(filesOf(unsaved));
            },
            LAST_SAVES_MS,
          );
        } else {
          resolve(filesOf([...editors].filter((each) => each.isUnsaved())));
        }
      }),
  );
}
