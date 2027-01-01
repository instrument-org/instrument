/**
 * The IPC channels by which main asks a window which of its open files have
 * changes that are not saved (`client/lib/unsaved-files.ts`): `ask` carries a
 * token and whether to try saving them first, and `answer` sends the token
 * back with them ({@link UnsavedFiles}).
 */
export const UNSAVED_FILES_CHANNEL = {
  answer: "unsaved-files:answer",
  ask: "unsaved-files:ask",
} as const;

/** The files open in a window's editors with changes not on disk. */
export interface UnsavedFiles {
  /** Whether any of them is being saved still, where the rest could not be. */
  areSavesUnderWay: boolean;
  paths: string[];
}

/**
 * How long a window gives its saves before it answers an ask to save first,
 * and how long main waits for that answer: a save of a large workbook keeps
 * the window busy meanwhile.
 */
export const LAST_SAVES_MS = 4000;
export const LAST_SAVES_ANSWER_MS = 5000;
