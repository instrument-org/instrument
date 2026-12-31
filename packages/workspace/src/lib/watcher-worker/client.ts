import { watch as fsWatch } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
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
/** The folders being moved or deleted (`withoutWatchesIn`), each by an object of its own, since one may be there twice. */
const holds = new Set<{ folder: string }>();
/**
 * The worker while it runs, with the watches open in it, what waits for it to
 * settle, and the opens waiting for a move or delete to end, by id.
 */
let running:
  | {
      settling: Map<number, () => void>;
      waiting: Map<number, Extract<ToWatcherWorker, { t: "watch" }>>;
      watchers: Map<number, WorkerWatcher>;
      worker: Worker;
    }
  | undefined;
/**
 * How many times the worker is started again after it stopped on its own (or
 * could not start) in one run of the process. Past it, every watch throws
 * (`workerGone`), as `fs.watch` does where the system refuses a watch, so
 * each caller does what it does for a folder it cannot watch, and no watch
 * opens on the calling thread.
 */
export const MOST_WATCHER_WORKER_RESTARTS = 3;

/** How many times the worker stopped on its own or could not start. */
let stops = 0;
/** What the watch throws once the worker has stopped too often. */
let workerGone: Error | undefined;
let nextId = 1;
/**
 * The paths whose last open in the worker `fs.watch` threw at, with what it
 * threw. The next open of one throws that here, as `fs.watch` on this thread
 * would have, so a caller that sets a failed watch up again (`watchFolder`,
 * `liveComputerFolder`) gives the folder up at its second try, as it does
 * where `fs.watch` throws, rather than trying again each time the failure
 * arrives. A folder that was not there (`ENOENT`) is not kept: a caller that
 * sets a failed watch up again looks for the folder first, so its next open
 * is of one made since.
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
  stops = 0;
  workerGone = undefined;
  refusedOpens.clear();
  const stopping = running;
  running = undefined;
  if (stopping) {
    void stopping.worker.terminate();
    endAll(stopping, "The watcher worker was replaced");
  }
}

/**
 * `fs.watch`, with the watcher in the process's watcher worker once one is
 * set (`setWatcherWorkerFactory`), so neither opening nor closing it holds
 * the calling thread: on macOS a `close` waits for the system's file events
 * service, seconds at a time while files change fast, and a look at a folder
 * a synced drive has evicted can wait on the network. Without a worker
 * (tests, scripts), it is `fs.watch` on this thread.
 *
 * A failure to open (a path that is not there included) and every later one
 * is the watch's `error`, after which it is closed, and a failure to open a
 * path that is there is thrown here at its next open too (`refusedOpens`). The watch opens
 * in the worker just after this returns, so a change in between may go
 * unreported, as one does while a macOS watcher's stream starts.
 *
 * A worker that stops on its own ends its watches with an `error`, and the
 * next watch starts another, up to {@link MOST_WATCHER_WORKER_RESTARTS}
 * times; past that, and where a worker could not start, this throws.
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
  if (!factory) {
    // As the caller asked, so a test's stand-in for `fs.watch` sees its call.
    return typeof optionsOrListener === "function"
      ? fsWatch(path, listener)
      : fsWatch(path, optionsOrListener, listener);
  }
  const worker = runningWorker(factory);
  const refused = refusedOpens.get(path);
  if (refused) {
    refusedOpens.delete(path);
    throw errorFrom(refused);
  }
  const watcher = new WorkerWatcher(nextId++, path, listener, persistent);
  worker.watchers.set(watcher.id, watcher);
  const message = { id: watcher.id, path, recursive, t: "watch" } as const;
  if (isHeld(path)) {
    worker.waiting.set(watcher.id, message);
  } else {
    send(worker, message);
  }
  keepAliveAsNeeded(worker);
  return watcher;
}

/**
 * Runs `act` with no watch open of `folder` or anything in it, for a move or
 * a delete, which Windows refuses while anything has a folder inside open.
 * Every watch there is closed first, and `act` starts once the system has let
 * go of them. Their owners hear it once `act` is over, as an `error`: told
 * before, they would read the folder again just then, which holds it open
 * too. A watch asked for meanwhile opens once `act` is over, and ends with
 * the error of a folder that is not there if it has gone.
 */
export async function withoutWatchesIn<T>(
  folder: string,
  act: () => Promise<T>,
): Promise<T> {
  const hold = { folder };
  holds.add(hold);
  const worker = running;
  const closed = worker ? closeWatchesIn(folder, worker) : [];
  try {
    if (worker) {
      await settled(worker);
    }
    return await act();
  } finally {
    holds.delete(hold);
    openWaiting();
    for (const watcher of closed) {
      watcher.end(new Error("Closed for its folder to be moved or deleted"));
    }
  }
}

/** Has the worker close the watches at and in `folder`, and answers them, their owners not told yet. */
function closeWatchesIn(
  folder: string,
  worker: NonNullable<typeof running>,
): WorkerWatcher[] {
  const inFolder = [...worker.watchers.values()].filter((watcher) =>
    isAtOrIn(folder, watcher.path),
  );
  for (const watcher of inFolder) {
    worker.watchers.delete(watcher.id);
    send(worker, { id: watcher.id, t: "close" });
  }
  keepAliveAsNeeded(worker);
  return inFolder;
}

/** Resolves once the worker has done all it was asked so far, a close an owner just asked for included. */
async function settled(worker: NonNullable<typeof running>): Promise<void> {
  await new Promise<void>((resolve) => {
    const id = nextId++;
    worker.settling.set(id, resolve);
    send(worker, { id, t: "settle" });
  });
}

/** Whether a watch of `path` waits for a move or delete under way (`withoutWatchesIn`). */
function isHeld(path: string): boolean {
  return [...holds].some(({ folder }) => isAtOrIn(folder, path));
}

/** Opens the watches asked for during a move or delete that is over. */
function openWaiting(): void {
  const worker = running;
  if (!worker) {
    return;
  }
  for (const [id, message] of worker.waiting) {
    if (!worker.watchers.has(id)) {
      // Closed before it ever opened.
      worker.waiting.delete(id);
    } else if (!isHeld(message.path)) {
      worker.waiting.delete(id);
      send(worker, message);
    }
  }
}

/** Whether `path` is `folder` or inside it, as the two are spelled. */
function isAtOrIn(folder: string, path: string): boolean {
  const within = relative(folder, path);
  return (
    within !== ".." && !within.startsWith(`..${sep}`) && !isAbsolute(within)
  );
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
  heard(note: Exclude<WatcherNote, { t: "settled" }>): void {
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

/**
 * The worker, started now where none runs. Throws where it could not start,
 * and once it has stopped more often than it is started again.
 */
function runningWorker(
  start: WatcherWorkerFactory,
): NonNullable<typeof running> {
  if (running) {
    return running;
  }
  if (workerGone) {
    throw workerGone;
  }
  let worker: Worker;
  try {
    worker = start({ name: "watcher" });
  } catch (error) {
    stopped(error);
    throw new Error("The watcher worker could not start", { cause: error });
  }
  const started = {
    settling: new Map<number, () => void>(),
    waiting: new Map<number, Extract<ToWatcherWorker, { t: "watch" }>>(),
    watchers: new Map<number, WorkerWatcher>(),
    worker,
  };
  running = started;
  // Until a watch that keeps the process alive opens.
  worker.unref();
  worker.on("message", (notes: WatcherNote[]) => {
    let ended = false;
    for (const note of notes) {
      if (note.t === "settled") {
        started.settling.get(note.id)?.();
        started.settling.delete(note.id);
        continue;
      }
      const watcher = started.watchers.get(note.id);
      if (note.t === "error") {
        ended = started.watchers.delete(note.id) || ended;
        if (note.atOpen && watcher && note.error.code !== "ENOENT") {
          refusedOpens.set(watcher.path, note.error);
        }
      }
      watcher?.heard(note);
    }
    if (ended) {
      keepAliveAsNeeded(started);
    }
  });
  // What it threw, for the log; `exit` follows.
  let threw: unknown;
  worker.on("error", (error) => {
    threw = error;
  });
  worker.on("exit", (code) => {
    if (running !== started) {
      return;
    }
    running = undefined;
    stopped(threw ?? new Error(`The watcher worker exited with code ${code}`));
    endAll(started, "The watcher worker stopped");
  });
  return started;
}

/** Counts a worker that stopped or could not start, and says so in the log. */
function stopped(cause: unknown): void {
  stops += 1;
  if (stops <= MOST_WATCHER_WORKER_RESTARTS) {
    console.warn(
      new Error("The watcher worker stopped; the next watch starts it again", {
        cause,
      }),
    );
    return;
  }
  workerGone = new Error(
    `Folder watches are off: the watcher worker stopped ${stops} times`,
    { cause },
  );
  console.warn(workerGone);
}

/** Ends what a worker that is gone had open, and what waited on it. */
function endAll(
  { settling, watchers }: NonNullable<typeof running>,
  message: string,
): void {
  for (const resolve of settling.values()) {
    resolve();
  }
  settling.clear();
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
