import { LEAVING_CHANNEL } from "@/shared/leaving";
import {
  LAST_SAVES_ANSWER_MS,
  UNSAVED_FILES_CHANNEL,
  type UnsavedFiles,
} from "@/shared/unsaved-files";
import { ipcMain, type WebContents } from "electron";
import { unique } from "radashi";

import { logger } from "../lib/electron-logger";

/**
 * How long a quit, or a window closing, waits on the windows to finish what
 * they put off. What they send is mostly a few small writes to main, so a
 * window that has not answered by then is likely one that cannot (loading its
 * page again), and the quit or the close goes on without it. A window whose page is gone, or has not started, so nobody
 * could have done anything in it yet, is not waited on at all. One whose page
 * has started is asked even while it is still loading: it shows, and takes
 * what a person does, before its last image is in.
 */
export const FINISH_BEFORE_LEAVING_MS = 2000;

let tokens = 0;

/** The windows whose page has started, and so hears an ask. */
const started = new WeakSet<WebContents>();

/** Hears each window's page start. Called before any window exists. */
export function serveLeaving(): void {
  ipcMain.on(LEAVING_CHANNEL.ready, ({ sender }) => {
    started.add(sender);
  });
}

/**
 * Asks each window to finish what it has put off (`client/lib/before-leaving.ts`)
 * and settles once every one has answered, or at `deadlineMs`. A quit ends in
 * `app.exit`, which unloads no page, so there this is the only way a deletion
 * still offering Undo, or typing not yet written into its draft, reaches main
 * before the process goes. A closing window is asked too, since what it has to
 * save can take longer than its unload.
 */
export async function finishBeforeLeaving(
  windows: readonly WebContents[],
  { deadlineMs = FINISH_BEFORE_LEAVING_MS }: { deadlineMs?: number } = {},
): Promise<void> {
  const { gone, waiting } = await askWindows(windows, {
    answer: LEAVING_CHANNEL.done,
    ask: LEAVING_CHANNEL.ask,
    deadlineMs,
  });
  if (gone > 0) {
    logger.info(
      `Went on past ${gone.toString()} window(s) whose page went before finishing`,
    );
  }
  if (waiting > 0) {
    logger.warn(
      `Went on without ${waiting.toString()} window(s) finishing what they put off`,
    );
  }
}

/**
 * The files open in the windows' editors with changes that are not saved
 * (`client/lib/unsaved-files.ts`), each once: with `saves`, those a last try
 * could not save, else as they stand. `isComplete` is false where a window
 * did not answer in time, so its files are not among them.
 */
export async function unsavedFilesIn(
  windows: readonly WebContents[],
  { saves }: { saves: boolean },
): Promise<UnsavedFiles & { isComplete: boolean }> {
  const { answers, waiting } = await askWindows(windows, {
    answer: UNSAVED_FILES_CHANNEL.answer,
    ask: UNSAVED_FILES_CHANNEL.ask,
    deadlineMs: saves ? LAST_SAVES_ANSWER_MS : FINISH_BEFORE_LEAVING_MS,
    detail: saves,
  });
  if (waiting > 0) {
    logger.warn(
      `${waiting.toString()} window(s) did not say which files are not saved`,
    );
  }
  // What each window's `initUnsavedFiles` answers with.
  const files = answers as UnsavedFiles[];
  return {
    areSavesUnderWay: files.some((each) => each.areSavesUnderWay),
    isComplete: waiting === 0,
    paths: unique(files.flatMap((each) => each.paths)),
  };
}

/**
 * Sends each window whose page has started the `ask`, with a token and
 * `detail`, and settles once every one has sent the token back on `answer`,
 * or at `deadlineMs`: with what each said, how many windows' pages went
 * first, and how many never answered.
 */
async function askWindows(
  windows: readonly WebContents[],
  {
    answer,
    ask,
    deadlineMs,
    detail,
  }: { answer: string; ask: string; deadlineMs: number; detail?: boolean },
): Promise<{ answers: unknown[]; gone: number; waiting: number }> {
  const answers: unknown[] = [];
  const asking = windows.filter(
    (contents) =>
      !contents.isDestroyed() && !contents.isCrashed() && started.has(contents),
  );
  if (asking.length === 0) {
    return { answers, gone: 0, waiting: 0 };
  }
  tokens += 1;
  const token = `leaving-${tokens.toString()}`;
  const waiting = new Set(asking.map((contents) => contents.id));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onDone:
    | ((event: { sender: WebContents }, said: unknown, told: unknown) => void)
    | undefined;
  // A window whose page goes while it is asked (a force quit ends every
  // process of the app) has nothing left to send.
  const goneWatches: (() => void)[] = [];
  let gone = 0;
  try {
    await new Promise<void>((resolve) => {
      const settle = (id: number) => {
        waiting.delete(id);
        if (waiting.size === 0) {
          resolve();
        }
      };
      onDone = ({ sender }, said, told) => {
        if (said === token) {
          answers.push(told);
          settle(sender.id);
        }
      };
      ipcMain.on(answer, onDone);
      timer = setTimeout(resolve, deadlineMs);
      for (const contents of asking) {
        const onGone = () => {
          if (waiting.has(contents.id)) {
            gone += 1;
            settle(contents.id);
          }
        };
        contents.on("render-process-gone", onGone);
        contents.on("destroyed", onGone);
        goneWatches.push(() => {
          contents.off("render-process-gone", onGone);
          contents.off("destroyed", onGone);
        });
        contents.send(ask, token, detail);
      }
    });
  } finally {
    clearTimeout(timer);
    if (onDone) {
      ipcMain.off(answer, onDone);
    }
    for (const unwatch of goneWatches) {
      unwatch();
    }
  }
  return { answers, gone, waiting: waiting.size };
}
