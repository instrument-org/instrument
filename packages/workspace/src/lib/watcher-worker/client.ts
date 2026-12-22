import { statSync, watch as fsWatch } from "node:fs";
import { type Worker, type WorkerOptions } from "node:worker_threads";

import type { ToWatcherWorker, WatcherError, WatcherNote } from "./protocol";

/**
 * Starts the watcher worker. The process supplies it (`install.ts`) because
 * only its build knows where the worker's code is: Studio's build emits it as
 * its own chunk.
 */
export type WatcherWorkerFactory = (options: WorkerOptions) => Worker;

/** The part of `fs.FSWatcher` a watch answers, on this thread or the worker's. */
export interface Watcher {
  close(): void;
  on(event: "error", listener: (error: Error) => void): this;
  ref(): this;
  unref(): this;
}

/** What `fs.watch` calls with each change. */
type WatchListener = (event: string, filename: null | string) => void;

type WatchOptions = {
  /** Whether the watch keeps the process alive; it does unless told not to. */
  persistent?: boolean;
  recursive?: boolean;
};

let factory: WatcherWorkerFactory | undefined;
/** The worker while it runs, with the watches open in it by id. */
let running:
  | { watchers: Map<number, WorkerWatcher>; worker: Worker }
  | undefined;
/** The worker ended on its own: watches open on the calling thread from then on. */
let gaveUp = false;
let nextId = 1;
/**
 * The paths whose last open in the worker `fs.watch` threw at, with what it
 * threw. The next open of one throws that here, as `fs.watch` on this thread
 * would have, so a caller that sets a failed watch up again (`watchFolder`,
 * `liveComputerFolder`) gives the folder up at its second try, as it does
 * where `fs.watch` throws, rather than trying again each time the failure
 * arrives.
 */
const refusedOpens = new Map<string, WatcherError>();

/**
 * Opens watches in a worker thread from now on, or, with nothing, on the
 * calling thread again. A worker already running is stopped, and its watches
 * end with an error.
 */
export function setWatcherWorkerFactory(
  next: WatcherWorkerFactory | undefined,
): void {
  factory = next;
  gaveUp = false;
  refusedOpens.clear();
  const stopping = running;
  running = undefined;
  if (stopping) {
    void stopping.worker.terminate();
    endAll(stopping.watchers, "The watcher worker was replaced");
  }
}

/**
 * `fs.watch`, with the watcher in the process's watcher worker once one is
 * set (`setWatcherWorkerFactory`), so neither opening nor closing it holds
 * the calling thread: on macOS a `close` waits for the system's file events
 * service, seconds at a time while files change fast. Without a worker
 * (tests, scripts), or once the worker ended on its own, it is `fs.watch`
 * on this thread.
 *
 * A path that is not there throws here, as `fs.watch` does; any other
 * failure to open, and every later one, is the watch's `error`, after which
 * it is closed, and a failure to open is thrown here at the path's next open
 * too (`refusedOpens`). The watch opens in the worker just after this returns, so a
 * change in between may go unreported, as one does while a macOS watcher's
 * stream starts.
 */
export function watch(path: string, listener: WatchListener): Watcher;
export function watch(
  path: string,
  options: WatchOptions,
  listener: WatchListener,
): Watcher;
export function watch(
  path: string,
  optionsOrListener: WatchListener | WatchOptions,
  maybeListener?: WatchListener,
): Watcher {
  const options =
    typeof optionsOrListener === "function" ? {} : optionsOrListener;
  const listener =
    typeof optionsOrListener === "function" ? optionsOrListener : maybeListener;
  if (!listener) {
    throw new TypeError("A watch needs a listener");
  }
  const { persistent = true, recursive = false } = options;
  const worker = factory && !gaveUp ? runningWorker(factory) : undefined;
  if (!worker) {
    // As the caller asked, so a test's stand-in for `fs.watch` sees its call.
    return typeof optionsOrListener === "function"
      ? fsWatch(path, listener)
      : fsWatch(path, optionsOrListener, listener);
  }
  statSync(path);
  const refused = refusedOpens.get(path);
  if (refused) {
    refusedOpens.delete(path);
    throw errorFrom(refused);
  }
  const watcher = new WorkerWatcher(nextId++, path, listener, persistent);
  worker.watchers.set(watcher.id, watcher);
  send(worker, { id: watcher.id, path, recursive, t: "watch" });
  keepAliveAsNeeded(worker);
  return watcher;
}

class WorkerWatcher implements Watcher {
  readonly id: number;
  readonly path: string;
  readonly #errorListeners: ((error: Error) => void)[] = [];
  readonly #listener: WatchListener;
  #open = true;
  #ref: boolean;

  constructor(
    id: number,
    path: string,
    listener: WatchListener,
    persistent: boolean,
  ) {
    this.id = id;
    this.path = path;
    this.#listener = listener;
    this.#ref = persistent;
  }

  /** Whether it is open and keeps the process alive. */
  get holdsProcess(): boolean {
    return this.#open && this.#ref;
  }

  close(): void {
    if (!this.#open) {
      return;
    }
    this.#open = false;
    const worker = running;
    if (worker?.watchers.get(this.id) === this) {
      worker.watchers.delete(this.id);
      send(worker, { id: this.id, t: "close" });
      keepAliveAsNeeded(worker);
    }
  }

  /** What the worker said of this watch. Nothing reaches a closed one. */
  heard(note: WatcherNote): void {
    if (!this.#open) {
      return;
    }
    if (note.t === "event") {
      this.#listener(note.event, note.filename);
      return;
    }
    this.end(errorFrom(note.error));
  }

  /** Ends it with `error`, closed already wherever it was open. */
  end(error: Error): void {
    if (!this.#open) {
      return;
    }
    this.#open = false;
    for (const listener of this.#errorListeners) {
      listener(error);
    }
  }

  on(_event: "error", listener: (error: Error) => void): this {
    this.#errorListeners.push(listener);
    return this;
  }

  ref(): this {
    this.#ref = true;
    if (running) {
      keepAliveAsNeeded(running);
    }
    return this;
  }

  unref(): this {
    this.#ref = false;
    if (running) {
      keepAliveAsNeeded(running);
    }
    return this;
  }
}

/** The worker, started now where none runs; nothing where it could not start. */
function runningWorker(
  start: WatcherWorkerFactory,
): typeof running | undefined {
  if (running) {
    return running;
  }
  let worker: Worker;
  try {
    worker = start({ name: "watcher" });
  } catch (error) {
    giveUp(error);
    return undefined;
  }
  const started = { watchers: new Map<number, WorkerWatcher>(), worker };
  running = started;
  // Until a watch that keeps the process alive opens.
  worker.unref();
  worker.on("message", (notes: WatcherNote[]) => {
    let ended = false;
    for (const note of notes) {
      const watcher = started.watchers.get(note.id);
      if (note.t === "error") {
        ended = started.watchers.delete(note.id) || ended;
        if (note.atOpen && watcher) {
          refusedOpens.set(watcher.path, note.error);
        }
      }
      watcher?.heard(note);
    }
    if (ended) {
      keepAliveAsNeeded(started);
    }
  });
  // Ends it too: `exit` follows.
  worker.on("error", (error) => {
    giveUp(error);
  });
  worker.on("exit", () => {
    if (running !== started) {
      return;
    }
    running = undefined;
    giveUp(new Error("The watcher worker stopped"));
    endAll(started.watchers, "The watcher worker stopped");
  });
  return started;
}

function giveUp(error: unknown): void {
  if (gaveUp) {
    return;
  }
  gaveUp = true;
  console.warn(
    new Error("Folder watches open on the calling thread from now on", {
      cause: error,
    }),
  );
}

function endAll(watchers: Map<number, WorkerWatcher>, message: string): void {
  const ending = [...watchers.values()];
  watchers.clear();
  for (const watcher of ending) {
    watcher.end(new Error(message));
  }
}

function send(
  { worker }: NonNullable<typeof running>,
  message: ToWatcherWorker,
): void {
  worker.postMessage(message);
}

/** Lets the worker keep the process alive only while a watch there should. */
function keepAliveAsNeeded({
  watchers,
  worker,
}: NonNullable<typeof running>): void {
  if ([...watchers.values()].some((watcher) => watcher.holdsProcess)) {
    worker.ref();
  } else {
    worker.unref();
  }
}

function errorFrom({ message, ...fields }: WatcherError): Error {
  return Object.assign(new Error(message), fields);
}
