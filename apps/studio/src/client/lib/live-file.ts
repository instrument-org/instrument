/**
 * The plumbing every live file editor shares (Markdown, code, CSV): the read
 * it opens on, the disk queue its saves and reads run through, the save that
 * follows the person leaving, the watch that pulls the agent's writes in, and
 * the file's renames and moves.
 */
import { useGroupTab } from "@/client/components/window/group-tab";
import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { finishBeforeLeaving } from "@/client/lib/before-leaving";
import { flushFileWrites, registerFileFlush } from "@/client/lib/file-flush";
import { logger } from "@/client/lib/logger";
import {
  type OpenEditor,
  registerOpenEditor,
} from "@/client/lib/unsaved-files";
import { rpcClient } from "@/client/rpc/client";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

export type SaveStatus = "error" | "saved" | "saving" | "unsaved";

/** How long the part of a file an agent's write changed stays lit. */
export const AGENT_FLASH_MS = 1800;

/** How long editing rests before a save, and the longest a save waits under steady editing. */
const SAVE_DEBOUNCE_MS = 400;
const SAVE_MAX_WAIT_MS = 2000;
/** How many rounds of follow-up saves a flush waits out before settling. */
const FLUSH_ROUNDS = 5;
/** How often an open editor looks for the agent's writes. */
const WATCH_INTERVAL_MS = 250;

/**
 * One file's disk I/O in order: each task runs once every task queued before
 * it has settled, so a merge never interleaves with a save in flight. A read
 * queued while one already waits is covered by that one. A task that throws
 * is logged and handed to `onError`, and the queue goes on.
 */
export function createDiskQueue({
  label,
  onError,
}: {
  /** Names the editor in the log when a task fails. */
  label: string;
  onError?: (message: string) => void;
}) {
  let queue: Promise<void> = Promise.resolve();
  let pullQueued = false;
  const run = (task: () => Promise<void>) => {
    queue = queue.then(task).catch((error: unknown) => {
      logger.error(`${label}:`, error);
      onError?.(error instanceof Error ? error.message : "Couldn’t save");
    });
    return queue;
  };
  return {
    /** Queues a read of the disk; one already waiting covers this one. */
    pull: (read: () => Promise<void>) => {
      if (pullQueued) {
        return;
      }
      pullQueued = true;
      void run(async () => {
        pullQueued = false;
        await read();
      });
    },
    run,
    /** Settles once everything queued so far has. */
    settled: () => queue,
  };
}

/**
 * One file's saves on its disk queue ({@link createDiskQueue}). Saves are
 * debounced, but never postponed past the max wait: a steady stream of edits
 * or agent writes must not keep the person's changes off disk. A task that
 * throws reports an error status and the queue goes on: with `isTold` where
 * the person has been told of the failure or is about to be, for another try
 * at one said before, a save a close asks for (`flush`'s `isAsking`), or
 * changes they let go of.
 */
export function createSaveQueue({
  label,
  onStatus,
  save,
}: {
  /** Names the editor in the log when a task fails. */
  label: string;
  onStatus: (status: SaveStatus, detail?: string, isTold?: boolean) => void;
  save: () => Promise<void>;
}) {
  // The last status said was a failure's.
  let isFailing = false;
  // A close waits on the saves, and asks about the ones that fail.
  let isAskedFor = false;
  let isDiscarded = false;
  const disk = createDiskQueue({
    label,
    onError: (message) => {
      const isTold = isFailing || isAskedFor || isDiscarded;
      isFailing = true;
      onStatus("error", message, isTold);
    },
  });
  const enqueue = disk.run;
  /** How many times the file has been renamed or moved. */
  let moves = 0;
  /** Runs `task`, or `again` where it failed because the file moved out from under it. */
  const againIfMoved = async (task: () => Promise<void>, again: () => void) => {
    const before = moves;
    try {
      await task();
    } catch (error) {
      if (moves === before) {
        throw error;
      }
      again();
    }
  };

  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let saveQueued = false;
  let isSaving = false;
  let pendingSince = 0;
  // The last save threw, so what it held is not on disk.
  let saveFailed = false;
  const queueSave = () => {
    if (saveQueued) {
      return;
    }
    saveQueued = true;
    void enqueue(async () => {
      saveQueued = false;
      await againIfMoved(
        async () => {
          isSaving = true;
          try {
            await save();
            saveFailed = false;
            isFailing = false;
          } catch (error) {
            saveFailed = true;
            throw error;
          } finally {
            isSaving = false;
          }
        },
        () => {
          schedule(0);
        },
      );
    });
  };

  // Read through a call: a save can schedule another while a flush awaits.
  const saveWaiting = () => saveQueued || saveTimer !== undefined;

  const pull = (read: () => Promise<void>) => {
    disk.pull(() =>
      againIfMoved(read, () => {
        pull(read);
      }),
    );
  };
  const schedule = (ms = SAVE_DEBOUNCE_MS) => {
    clearTimeout(saveTimer);
    pendingSince ||= Date.now();
    isFailing = false;
    isDiscarded = false;
    onStatus("unsaved");
    saveTimer = setTimeout(
      () => {
        saveTimer = undefined;
        pendingSince = 0;
        queueSave();
      },
      Math.max(0, Math.min(ms, pendingSince + SAVE_MAX_WAIT_MS - Date.now())),
    );
  };

  return {
    /** Stops a scheduled save from running. */
    cancel: () => {
      clearTimeout(saveTimer);
    },
    /** Lets go of what is not saved: no save is tried again until the next edit schedules one. */
    discard: () => {
      clearTimeout(saveTimer);
      saveTimer = undefined;
      pendingSince = 0;
      saveFailed = false;
      isDiscarded = true;
    },
    /**
     * Runs a scheduled save now, or tries again, once, a save that failed;
     * settles once everything queued is done, including the saves those saves
     * schedule (a conflict merged in, text typed while one was in flight),
     * for a few rounds at most. With `isAsking`, whoever flushes tells the
     * person what fails. With `isLast`, the editor is going and what fails
     * goes with it, so a failure said before is said again.
     */
    flush: async ({
      isAsking = false,
      isLast = false,
    }: { isAsking?: boolean; isLast?: boolean } = {}) => {
      isAskedFor ||= isAsking;
      if (isLast) {
        isFailing = false;
      }
      if (saveFailed && !saveWaiting()) {
        queueSave();
      }
      for (let round = 0; round < FLUSH_ROUNDS; round++) {
        if (saveTimer !== undefined) {
          clearTimeout(saveTimer);
          saveTimer = undefined;
          pendingSince = 0;
          queueSave();
        }
        await disk.settled();
        if (!saveWaiting()) {
          break;
        }
      }
      if (isAsking) {
        isAskedFor = false;
      }
    },
    /** Whether, once the queue settles, no save is waiting. */
    idle: async () => {
      await disk.settled();
      return !saveQueued && saveTimer === undefined;
    },
    /** Whether the last save failed, with none waiting or under way that may land yet. */
    hasFailed: () => saveFailed && !isSaving && !saveWaiting(),
    /** Whether an edit is not on disk: its save waits, is under way or failed. */
    isUnsaved: () => saveFailed || isSaving || saveWaiting(),
    /** The file was renamed or moved: what failed at its old path is tried again. */
    moved: () => {
      moves += 1;
      if (isFailing) {
        schedule(0);
      }
    },
    /** Queues a read of the disk; one already waiting covers this one. */
    pull,
    /** Marks the file unsaved and saves it once editing rests for `ms`. */
    schedule,
  };
}

/**
 * Leaving is a save: the window hiding, the window closing or the app
 * quitting (`before-leaving.ts`), and, given the editor's element, the caret
 * going elsewhere. Returns the way to stop.
 */
export function flushOnLeave(flush: () => Promise<void>, editor?: HTMLElement) {
  const onFocusOut = (e: FocusEvent) => {
    if (
      !(e.relatedTarget instanceof Node) ||
      !editor?.contains(e.relatedTarget)
    ) {
      void flush();
    }
  };
  const onHide = () => {
    if (document.visibilityState === "hidden") {
      void flush();
    }
  };
  // Each job runs once, and a close or a quit asked for can still be called
  // off, so the job puts itself back for the next one.
  let leave = () => {};
  const flushBeforeLeaving = () => {
    leave = finishBeforeLeaving(() => {
      flushBeforeLeaving();
      return flush();
    });
  };
  flushBeforeLeaving();
  editor?.addEventListener("focusout", onFocusOut);
  document.addEventListener("visibilitychange", onHide);
  return () => {
    editor?.removeEventListener("focusout", onFocusOut);
    document.removeEventListener("visibilitychange", onHide);
    leave();
  };
}

/**
 * The file as an editor opens on it: read once as the editor mounts, since
 * another view of it may have just left its own read in the cache from before
 * it saved, and kept through a rename or a move, which the editor's session
 * follows (`useSessionOnFile`). `data` is undefined until it is read.
 */
export function useOpenedFile(hostPath: string) {
  const [readAt, setReadAt] = useState(hostPath);
  const { data, error, isFetchedAfterMount } = useQuery({
    ...rpcClient.files.read.queryOptions({ input: { path: readAt } }),
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  });
  const opened = isFetchedAfterMount ? data : undefined;
  if (opened === undefined && readAt !== hostPath) {
    setReadAt(hostPath);
  }
  return {
    data: opened,
    error: isFetchedAfterMount && !data ? error : null,
  };
}

/**
 * Keeps an open editor's session on its file: told where the file is each time
 * it is renamed or moved, and its unsaved words within reach by that path
 * (`file-flush.ts`) and of a close or a quit (`unsaved-files.ts`).
 */
export function useSessionOnFile(
  hostPath: string,
  session:
    | null
    | (Pick<OpenEditor, "discard" | "flush" | "hasFailed" | "isUnsaved"> & {
        moveTo: (hostPath: string) => void;
      }),
) {
  const tabId = useGroupTab()?.id;
  useEffect(() => {
    if (!session) {
      return;
    }
    session.moveTo(hostPath);
    return registerFileFlush(hostPath, session.flush);
  }, [hostPath, session]);
  useEffect(() => {
    if (!session) {
      return;
    }
    const { discard, flush, hasFailed, isUnsaved } = session;
    return registerOpenEditor({
      discard,
      flush,
      hasFailed,
      hostPath,
      isUnsaved,
      tabId,
    });
  }, [hostPath, session, tabId]);
}

/**
 * Watches the file on disk, four times a second while it is open in the tab
 * up, and pulls each change into the editor's session once it has one. A tab
 * behind another stops watching, and coming back to it takes in what changed
 * meanwhile in one pull, in front of the person. Returns when the file was
 * last written, as the watch last saw it.
 */
export function usePullOnDiskChange(
  hostPath: string,
  session: null | { pull: () => void },
  { enabled = true }: { enabled?: boolean } = {},
) {
  const isActiveTab = useIsActiveTab();
  const watched = useQuery({
    ...rpcClient.files.live.info.experimental_liveOptions({
      // A key of its own rather than `enabled`, which would leave the watch
      // running under an observer that only stopped reading it.
      input: isActiveTab
        ? { intervalMs: WATCH_INTERVAL_MS, path: hostPath }
        : skipToken,
    }),
    enabled,
  });
  const modifiedAt = watched.data?.modifiedAt;
  useEffect(() => {
    if (modifiedAt !== undefined) {
      session?.pull();
    }
  }, [modifiedAt, session]);
  useEffect(() => {
    if (!session) {
      return;
    }
    const pull = () => {
      session.pull();
    };
    let set = pulls.get(hostPath);
    if (!set) {
      set = new Set();
      pulls.set(hostPath, set);
    }
    set.add(pull);
    return () => {
      set.delete(pull);
      if (set.size === 0) {
        pulls.delete(hostPath);
      }
    };
  }, [hostPath, session]);
  return modifiedAt;
}

/** Each open editor's pull, by the path of its file. */
const pulls = new Map<string, Set<() => void>>();

/**
 * Has every editor open on the file take in what is on disk now, without
 * waiting for its next look, and settles once each has: a write the app makes
 * itself, such as a restore, is in the file's editors before anything shows
 * them.
 */
export async function takeInFileWrites(hostPath: string) {
  for (const pull of pulls.get(hostPath) ?? []) {
    pull();
  }
  // An editor's flush settles once everything on its disk queue has, the
  // pull just queued among them.
  await flushFileWrites(hostPath);
}
