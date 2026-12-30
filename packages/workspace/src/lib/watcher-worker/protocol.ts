/**
 * What the watcher worker (`worker.ts`) and its client (`client.ts`) send
 * each other. Imports nothing, so the worker runs from source in a test.
 */

/** Asks the worker to open a watch, to close one it opened, or to say once it has done all it was asked before (`settle`). */
export type ToWatcherWorker =
  | {
      id: number;
      path: string;
      recursive: boolean;
      t: "watch";
    }
  | { id: number; t: "close" }
  | { id: number; t: "settle" };

/** An error a watch ended with, as `fs.watch` gave it. */
export type WatcherError = {
  code?: string;
  errno?: number;
  message: string;
  path?: string;
  syscall?: string;
};

/**
 * What happened to one watch: an event `fs.watch` reported, or the error that
 * ended it, with whether `fs.watch` threw it at the open (`atOpen`) rather
 * than a watch that had opened failing. `settled` answers a `settle`, by its
 * id.
 */
export type WatcherNote =
  | { event: string; filename: null | string; id: number; t: "event" }
  | { atOpen: boolean; error: WatcherError; id: number; t: "error" }
  | { id: number; t: "settled" };
