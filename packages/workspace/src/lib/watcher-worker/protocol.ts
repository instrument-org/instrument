/**
 * What the watcher worker (`worker.ts`) and its client (`client.ts`) send
 * each other. Imports nothing, so the worker runs from source in a test.
 */

/** Asks the worker to open a watch, or to close one it opened. */
export type ToWatcherWorker =
  | {
      id: number;
      path: string;
      recursive: boolean;
      t: "watch";
    }
  | { id: number; t: "close" };

/** An error a watch ended with, as `fs.watch` gave it. */
export type WatcherError = {
  code?: string;
  errno?: number;
  message: string;
  path?: string;
  syscall?: string;
};

/** What happened to one watch: an event `fs.watch` reported, or the error that ended it. */
export type WatcherNote =
  | { event: string; filename: null | string; id: number; t: "event" }
  | { error: WatcherError; id: number; t: "error" };
