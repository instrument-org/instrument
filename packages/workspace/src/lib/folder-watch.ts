import ms from "ms";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";

import { afterFolderAppears, isFolder } from "./folder-appears";
import { folderFingerprint } from "./folder-fingerprint";
import { lookWhileInFront } from "./in-front";
import { SKILL_ARTIFACT_IGNORE } from "./skill-artifact-ignore";
import { watchedFolderGone } from "./watched-folder-gone";
import { type Watcher, watch } from "./watcher-worker/client";

/** Long enough that a save and the editor's rename around it are one change. */
const SETTLE_MS = ms("150 milliseconds");

/**
 * How often the folder is read again whatever the watchers said, while a
 * window is in front, and as each comes forward: what they missed (a change
 * deeper than they watch, an event the system dropped, a network or synced
 * folder that reports nothing) is found then. Behind every window, the
 * watchers alone report, unless the watch asks to be read always
 * (`recheckAlwaysMs`).
 */
const RECHECK_MS = ms("1 minute");

/** A folder's state when it is not there, which no fingerprint equals. */
const GONE = "gone";

/** Folders inside the person's that change without anyone editing them. */
const UNWATCHED = new Set([...SKILL_ARTIFACT_IGNORE, ".git"]);

interface Watched {
  listeners: Set<() => void>;
  stop: () => void;
}

/** One watch per folder and depth, however many are listening. */
const WATCHED = new Map<string, Watched>();

/**
 * Calls `onChange` when what a folder of the person's holds changes: a file
 * added, removed, or saved with different contents, by anyone. A save that
 * leaves a file as it was is no change (`folder-fingerprint.ts`).
 *
 * The folder and, to `depth`, the folders in it are watched, so an edit
 * there is heard within a beat; everything below is read again as a window
 * comes forward and every {@link RECHECK_MS} while one is in front (and,
 * with `recheckAlwaysMs`, on that timer behind every window too), which
 * also catches what a watcher missed. A watcher
 * that fails is set up again rather than given up on, and a folder that is
 * removed is waited for again, so neither ends the watch. A folder not made
 * yet (a workspace that never saved a memory has no `Memory/`) is waited for
 * the same way, and its turning up is a change.
 *
 * Returns the stop. Several callers watching one folder share one watch.
 */
export function watchFolder(
  dir: string,
  {
    depth = 1,
    onChange,
    recheckAlwaysMs,
    recheckMs = RECHECK_MS,
  }: {
    depth?: number;
    onChange: () => void;
    /**
     * How often it is also read whether or not a window is in
     * front, for a folder whose missed change can't wait for one to come
     * forward. Unset, behind every window the watchers alone report.
     */
    recheckAlwaysMs?: number;
    /** How often it is read regardless while a window is in front; the default suits every folder of the person's. */
    recheckMs?: number;
  },
): () => void {
  const key = `${path.resolve(dir)}\0${depth}\0${recheckMs}\0${recheckAlwaysMs ?? ""}`;
  let watched = WATCHED.get(key);
  if (!watched) {
    const listeners = new Set<() => void>();
    const stop = startWatching(
      dir,
      { depth, recheckAlwaysMs, recheckMs },
      () => {
        for (const listener of listeners) {
          listener();
        }
      },
    );
    watched = { listeners, stop };
    WATCHED.set(key, watched);
  }
  const { listeners } = watched;
  const listener = () => {
    onChange();
  };
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && WATCHED.get(key) === watched) {
      WATCHED.delete(key);
      watched.stop();
    }
  };
}

/** Stops every watch, for a process shutting down. */
export function stopWatchingFolders(): void {
  for (const watched of WATCHED.values()) {
    watched.stop();
  }
  WATCHED.clear();
}

function startWatching(
  dir: string,
  {
    depth,
    recheckAlwaysMs,
    recheckMs,
  }: { depth: number; recheckAlwaysMs?: number; recheckMs: number },
  changed: () => void,
): () => void {
  let stopped = false;
  // Each folder's watcher, with the folder's identity when it was set, so a
  // folder removed and made again under the same name is watched afresh.
  let watchers = new Map<string, { identity: string; watcher: Watcher }>();
  let stopWaiting: (() => void) | undefined;
  let settle: NodeJS.Timeout | undefined;
  // What the folder held when last read; undefined until the first read.
  let last: string | undefined;
  let reading: Promise<void> | undefined;
  let readAgain = false;
  // A watcher was dropped, so the next read sets it up again even when
  // nothing it reads has changed.
  let rearm = false;
  // The folders `arm` last set out to watch, each with its identity.
  let armedFor = "";

  const unwatch = () => {
    for (const { watcher } of watchers.values()) {
      watcher.close();
    }
    watchers = new Map();
  };

  /** Closes one folder's watcher, so the next `arm` sets it up again. */
  const drop = (folder: string, watcher: Watcher) => {
    if (watchers.get(folder)?.watcher === watcher) {
      watchers.delete(folder);
    }
    watcher.close();
  };

  const soon = () => {
    if (stopped) {
      return;
    }
    clearTimeout(settle);
    settle = setTimeout(() => {
      void read();
    }, SETTLE_MS);
  };

  /**
   * Watches the folder and the folders in it, to `depth`, leaving a watcher
   * that still has its folder as it is. Closing one holds the thread that
   * closes it: on macOS it waits on the system's file events service,
   * seconds at a time when that is busy, and this runs after every change
   * read. So each opens in the process's watcher worker where it has one
   * (`watcher-worker/client.ts`), whose thread a slow close holds instead.
   */
  const arm = () => {
    const wanted = foldersToWatch(dir, depth);
    armedFor = keyOf(wanted);
    for (const [folder, { identity, watcher }] of watchers) {
      if (wanted.get(folder) !== identity) {
        drop(folder, watcher);
      }
    }
    for (const [folder, identity] of wanted) {
      if (watchers.has(folder)) {
        continue;
      }
      try {
        const watcher = watch(folder, (_event, filename) => {
          // Left open, it would push the read back without end.
          if (watchedFolderGone(folder, filename)) {
            drop(folder, watcher);
            rearm = true;
          }
          soon();
        });
        // A watcher that fails (its folder removed, a handle the system took
        // back) is read past and set up again, never left dead.
        watcher.on("error", () => {
          drop(folder, watcher);
          rearm = true;
          soon();
        });
        watchers.set(folder, { identity, watcher });
        // What landed in it before it was watched is not reported.
        readAgain = true;
      } catch {
        // Gone between the listing and the watch: the read after this
        // finds out which.
        soon();
      }
    }
  };

  const read = async (): Promise<void> => {
    if (reading) {
      readAgain = true;
      return reading;
    }
    reading = (async () => {
      do {
        readAgain = false;
        if (stopped) {
          return;
        }
        const now = isFolder(dir) ? await folderFingerprint(dir) : GONE;
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by stop() while the fingerprint was read
        if (stopped) {
          return;
        }
        const first = last === undefined;
        if (now === last) {
          // A new folder with no file in it yet leaves the fingerprint as it
          // was: a cloud drive makes one before it brings what goes in it.
          if (
            now !== GONE &&
            (rearm || keyOf(foldersToWatch(dir, depth)) !== armedFor)
          ) {
            rearm = false;
            arm();
          }
          continue;
        }
        last = now;
        if (now === GONE) {
          unwatch();
          stopWaiting?.();
          stopWaiting = afterFolderAppears(dir, soon);
        } else {
          stopWaiting?.();
          stopWaiting = undefined;
          // What it holds changed, and with it maybe the folders to watch.
          rearm = false;
          arm();
        }
        if (!first) {
          changed();
        }
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- set by another change while the folder was read
      } while (readAgain);
    })().finally(() => {
      reading = undefined;
    });
    return reading;
  };

  const stopRechecking = lookWhileInFront(() => {
    void read();
  }, recheckMs);
  const recheckAlways =
    recheckAlwaysMs === undefined
      ? undefined
      : setInterval(() => void read(), recheckAlwaysMs);
  recheckAlways?.unref();
  // The first read, unless a window in front has just started it.
  if (!reading) {
    void read();
  }

  return () => {
    stopped = true;
    stopRechecking();
    clearInterval(recheckAlways);
    clearTimeout(settle);
    stopWaiting?.();
    unwatch();
  };
}

/** The folder and the folders in it, to `depth`, each with its identity. */
function foldersToWatch(dir: string, depth: number): Map<string, string> {
  const folders = new Map<string, string>();
  for (const folder of [dir, ...foldersIn(dir, depth)]) {
    const identity = identityOf(folder);
    if (identity !== undefined) {
      folders.set(folder, identity);
    }
  }
  return folders;
}

/** One string for a set of folders, the same whatever order they are in. */
function keyOf(folders: ReadonlyMap<string, string>): string {
  return JSON.stringify(
    [...folders]
      .map(([folder, identity]) => `${identity} ${folder}`)
      .toSorted(),
  );
}

/** Which folder is at `folder` now, or nothing where none is. */
function identityOf(folder: string): string | undefined {
  try {
    const stat = statSync(folder, { bigint: true });
    return stat.isDirectory() ? `${stat.dev}:${stat.ino}` : undefined;
  } catch {
    return undefined;
  }
}

/** The folders under `dir` a watcher is set on, to `depth`. */
function foldersIn(dir: string, depth: number): string[] {
  if (depth <= 0) {
    return [];
  }
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isDirectory() && !UNWATCHED.has(entry.name))
    .flatMap((entry) => {
      const folder = path.join(dir, entry.name);
      return [folder, ...foldersIn(folder, depth - 1)];
    });
}
