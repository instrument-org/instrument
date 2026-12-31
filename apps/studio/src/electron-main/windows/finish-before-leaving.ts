import { LEAVING_CHANNEL } from "@/shared/leaving";
import { ipcMain, type WebContents } from "electron";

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
  const asking = windows.filter(
    (contents) =>
      !contents.isDestroyed() && !contents.isCrashed() && started.has(contents),
  );
  if (asking.length === 0) {
    return;
  }
  tokens += 1;
  const token = `leaving-${tokens.toString()}`;
  const waiting = new Set(asking.map((contents) => contents.id));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onDone:
    | ((event: { sender: WebContents }, said: unknown) => void)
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
      onDone = ({ sender }, said) => {
        if (said === token) {
          settle(sender.id);
        }
      };
      ipcMain.on(LEAVING_CHANNEL.done, onDone);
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
        contents.send(LEAVING_CHANNEL.ask, token);
      }
    });
  } finally {
    clearTimeout(timer);
    if (onDone) {
      ipcMain.off(LEAVING_CHANNEL.done, onDone);
    }
    for (const unwatch of goneWatches) {
      unwatch();
    }
  }
  if (gone > 0) {
    logger.info(
      `Went on past ${gone.toString()} window(s) whose page went before finishing`,
    );
  }
  if (waiting.size > 0) {
    logger.warn(
      `Went on without ${waiting.size.toString()} window(s) finishing what they put off`,
    );
  }
}
