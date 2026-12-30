import fs from "node:fs";
import { parentPort } from "node:worker_threads";

import type { ToWatcherWorker, WatcherError, WatcherNote } from "./protocol.ts";

// The thread a process's folder watches live on (`client.ts` starts it).
// On macOS a watcher's `close` waits for the system's file events service,
// seconds at a time while files change fast, and here that wait holds only
// this thread. What the watches report goes to the client in batches, one
// message per turn of this thread's loop. Imports only Node and the
// protocol's types, so a test starts it from source. Outside a worker (a
// module importing it plainly) it does nothing.
const port = parentPort;
if (port) {
  const watchers = new Map<number, fs.FSWatcher>();
  let notes: WatcherNote[] = [];

  const note = (next: WatcherNote) => {
    if (notes.length === 0) {
      setImmediate(() => {
        const sent = notes;
        notes = [];
        port.postMessage(sent);
      });
    }
    notes.push(next);
  };

  const ended = (id: number, error: unknown, atOpen: boolean) => {
    watchers.delete(id);
    note({ atOpen, error: describe(error), id, t: "error" });
  };

  port.on("message", (message: ToWatcherWorker) => {
    if (message.t === "close") {
      const watcher = watchers.get(message.id);
      watchers.delete(message.id);
      watcher?.close();
      return;
    }
    if (message.t === "settle") {
      note({ id: message.id, t: "settled" });
      return;
    }
    const { id, path, recursive } = message;
    try {
      const watcher = fs.watch(path, { recursive }, (event, filename) => {
        note({ event, filename, id, t: "event" });
      });
      // Node closes a watcher that errors.
      watcher.on("error", (error) => {
        ended(id, error, false);
      });
      // The client keeps the process alive while it has a watch that should.
      watcher.unref();
      watchers.set(id, watcher);
    } catch (error) {
      ended(id, error, true);
    }
  });
}

function describe(error: unknown): WatcherError {
  if (!(error instanceof Error)) {
    return { message: String(error) };
  }
  const { code, errno, path, syscall }: NodeJS.ErrnoException = error;
  return { code, errno, message: error.message, path, syscall };
}
