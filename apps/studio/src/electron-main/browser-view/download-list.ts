import type { DownloadItem } from "electron";

import { publisher } from "@/electron-main/rpc/publisher";
import { pageAddress } from "@instrument-org/shared";
import { type HistoryAction } from "@instrument-org/workspace/actions";
import {
  type BrowserDownload,
  getDownloadsStore,
} from "@/electron-main/stores/workspace/downloads";
import nodePath from "node:path";

import { isDownloadFileThere, lookForDownloadFiles } from "./download-files";
import { needsSpace, watchSpace } from "./download-space";

// How many finished downloads the list keeps before dropping the oldest, for
// Activity to read back past what the popover shows.
const KEEP = 1000;
// How many the downloads popover shows, newest first.
const SHOWN = 100;
// How often a download's progress reaches the window at most. Chromium reports
// every chunk it writes.
const PROGRESS_INTERVAL_MS = 250;

let downloads: BrowserDownload[] | null = null;
// The transfers still running, for a cancel to reach.
const running = new Map<string, DownloadItem>();
// When each of those last had new data, or began.
const receivedAt = new Map<string, number>();

/**
 * The page a download started from and, when a press there started it, where
 * in the page: what the window draws the download leaving from. Kept for this
 * run alone, since it only means something the moment the download begins.
 */
export interface DownloadOrigin {
  targetId: string;
  x?: number;
  y?: number;
}

const origins = new Map<string, DownloadOrigin>();
let progressTimer: null | ReturnType<typeof setTimeout> = null;
// What hears of every change to the list, a running download's progress
// included, as often as the window does.
const watchers = new Set<() => void>();

// The list as last saved. A download that was running when the app last quit
// stopped with it, so it reads as failed.
function list(): BrowserDownload[] {
  downloads ??= getDownloadsStore()
    .get("downloads")
    .map((download) =>
      download.state === "progressing" || download.state === "interrupted"
        ? { ...download, state: "failed" as const }
        : download,
    );
  return downloads;
}

function changed() {
  if (progressTimer) {
    clearTimeout(progressTimer);
    progressTimer = null;
  }
  getDownloadsStore().set("downloads", list());
  tell();
}

// Says to the window and the watchers that the list reads otherwise now.
function tell() {
  publisher.publish("browser.downloads-changed", null);
  for (const watcher of watchers) {
    watcher();
  }
}

// Progress is said to the window but not saved: a relaunch reads a running
// download as failed whatever its count was.
function progressed() {
  progressTimer ??= setTimeout(() => {
    progressTimer = null;
    tell();
  }, PROGRESS_INTERVAL_MS);
}

function update(id: string, patch: Partial<BrowserDownload>) {
  downloads = list().map((download) =>
    download.id === id ? { ...download, ...patch } : download,
  );
}

/**
 * Puts a download on the list and follows it to the end. `savePath` is
 * where the file is being written, or null for a download with none yet:
 * one the system is asking the person where to put (`asked`), which joins
 * the list only once they have picked a place, as a browser's does, and
 * never when they cancel the question; and otherwise one that failed before
 * it began because no folder took it. `agent` marks one an agent saved in
 * its work folder, which is not the person's own. `filename` is the name the
 * list shows, the transfer's own without it; an asked download shows the
 * name the person gave it. `replaces` is the stopped or failed download this
 * one tries again, whose row it takes the place of as it joins the list.
 * Returns its id on the list.
 */
export function trackDownload(
  item: DownloadItem,
  savePath: null | string,
  {
    agent = false,
    asked = false,
    filename = item.getFilename(),
    origin = null,
    replaces,
  }: {
    agent?: boolean;
    asked?: boolean;
    filename?: string;
    origin?: DownloadOrigin | null;
    replaces?: string;
  } = {},
): string {
  const id = crypto.randomUUID();
  if (replaces !== undefined) {
    // Its row waits for as long as the person takes to say where it goes.
    retrying.set(replaces, Infinity);
  }
  let listed = false;
  const putOnList = (path: null | string) => {
    listed = true;
    if (origin) {
      origins.set(id, origin);
    }
    const download: BrowserDownload = {
      ...(agent ? { agent } : {}),
      filename: asked && path ? nodePath.basename(path) : filename,
      id,
      path,
      receivedBytes: 0,
      startedAt: Date.now(),
      state: path ? "progressing" : "failed",
      totalBytes: item.getTotalBytes(),
      url: item.getURL(),
    };
    if (replaces !== undefined) {
      retrying.delete(replaces);
      origins.delete(replaces);
    }
    const others = list().filter((entry) => entry.id !== replaces);
    const finished = others.filter((entry) => !running.has(entry.id));
    const dropped = new Set(finished.slice(KEEP - 1).map((entry) => entry.id));
    downloads = [download, ...others.filter((entry) => !dropped.has(entry.id))];
    changed();
  };
  if (!savePath && !asked) {
    putOnList(null);
    return id;
  }
  // The place the person picked, once the system's question is answered.
  const placed = () => item.getSavePath() || savePath;
  const listOncePlaced = () => {
    if (!listed && placed()) {
      putOnList(placed());
    }
    return listed;
  };
  listOncePlaced();
  running.set(id, item);
  receivedAt.set(id, Date.now());
  let received = item.getReceivedBytes();
  item.on("updated", (_event, state) => {
    // Chromium says this for a retry that got nothing too.
    if (item.getReceivedBytes() > received) {
      receivedAt.set(id, Date.now());
    }
    received = item.getReceivedBytes();
    if (!listOncePlaced()) {
      return;
    }
    update(id, {
      path: placed(),
      receivedBytes: item.getReceivedBytes(),
      state,
      totalBytes: item.getTotalBytes(),
    });
    progressed();
  });
  watchSpace(item, {
    folder: () => nodePath.dirname(placed() ?? ""),
    onChange: tell,
  });
  item.once("done", (_event, state) => {
    running.delete(id);
    receivedAt.delete(id);
    if (!listOncePlaced()) {
      if (replaces !== undefined) {
        retrying.delete(replaces);
      }
      return;
    }
    update(id, {
      endedAt: Date.now(),
      path: placed(),
      receivedBytes: item.getReceivedBytes(),
      state:
        state === "completed"
          ? "completed"
          : state === "cancelled"
            ? "canceled"
            : "failed",
      totalBytes: item.getTotalBytes(),
    });
    changed();
  });
  return id;
}

/** Calls `watcher` on every change to the list until the returned function is called. */
export function watchDownloads(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
}

/** Puts each download's file where `where` says it is now, a running one's as it was. */
export function moveDownloads(where: (hostPath: string) => string) {
  const moved = list().map((download) => {
    const path =
      download.path === null || running.has(download.id)
        ? download.path
        : where(download.path);
    return path === download.path ? download : { ...download, path };
  });
  if (moved.some((download, index) => download !== downloads?.[index])) {
    downloads = moved;
    changed();
  }
}

/** The whole list, newest first, each with its transfer while it runs. */
export function allDownloads(): (BrowserDownload & {
  running?: DownloadItem;
})[] {
  return list().map((download) => {
    const item = running.get(download.id);
    return item ? { ...download, running: item } : download;
  });
}

/** Whether a finished download's file was where it was saved when last looked for ({@link lookForDownloads}). */
export function isDownloadThere(download: BrowserDownload): boolean {
  return (
    download.state === "completed" &&
    download.path !== null &&
    isDownloadFileThere(download.id)
  );
}

/**
 * Looks again for the files of the finished downloads, the newest `count` on
 * the list or all of them, waiting only a moment on a disk that doesn't
 * answer (`lookForDownloadFiles`). A file found gone or back is told of as
 * any other change to the list.
 */
export function lookForDownloads(count?: number): Promise<void> {
  return lookForDownloadFiles(
    list()
      .slice(0, count)
      .flatMap(({ id, path, state }) =>
        state === "completed" && path !== null ? [{ id, path }] : [],
      ),
    tell,
  );
}

/** {@link listDownloads}, once the files it shows have been looked for. */
export async function readDownloads() {
  await lookForDownloads(SHOWN);
  return listDownloads();
}

/**
 * The newest of the list, as the popover shows them, each finished download
 * saying whether its file is still where it was saved, as last known.
 */
export function listDownloads(): (BrowserDownload & {
  canResume: boolean;
  exists: boolean;
  /** Stopped with too little space on its disk for the rest of it. */
  needsSpace: boolean;
  origin?: DownloadOrigin;
  paused: boolean;
})[] {
  return list()
    .slice(0, SHOWN)
    .map((download) => ({
      ...download,
      needsSpace: isShortOfSpace(download.id),
      ...(origins.has(download.id) ? { origin: origins.get(download.id) } : {}),
      canResume: running.get(download.id)?.canResume() ?? false,
      paused: running.get(download.id)?.isPaused() ?? false,
      exists: isDownloadThere(download),
    }));
}

function isShortOfSpace(id: string): boolean {
  const item = running.get(id);
  return item !== undefined && needsSpace(item);
}

/** The file names of the downloads still running, newest first. */
export function runningDownloadNames(): string[] {
  return list()
    .filter((download) => running.has(download.id))
    .map((download) => download.filename);
}

/** The downloads still running, paused and dropped ones too, each with when it last had new data. */
export function runningDownloads(): { id: string; receivedAt: number }[] {
  return list().flatMap(({ id }) => {
    const at = receivedAt.get(id);
    return at === undefined ? [] : [{ id, receivedAt: at }];
  });
}

/** Stops a running download; its `done` takes it off the running list. */
export function cancelDownload(id: string) {
  running.get(id)?.cancel();
}

/** Pauses a running download, as a browser's Pause does, until the person resumes it. */
export function pauseDownload(id: string) {
  running.get(id)?.pause();
}

/** Resumes a paused download, or one the network dropped, from where it stopped. */
export function resumeDownload(id: string) {
  const item = running.get(id);
  if (item?.canResume()) {
    item.resume();
  }
}

/** Takes a finished download off the list. The file stays where it is. */
export function removeDownload(id: string) {
  removeDownloads([id]);
}

/**
 * Takes finished downloads off the list by id, saving the list once
 * however many go. A running one stays; the files stay where they are.
 */
export function removeDownloads(ids: readonly string[]) {
  const removed = new Set(ids.filter((id) => !running.has(id)));
  if (removed.size === 0) {
    return;
  }
  for (const id of removed) {
    origins.delete(id);
  }
  downloads = list().filter((download) => !removed.has(download.id));
  changed();
}

/** How long a retry is given to begin before Try again starts another. */
const RETRY_BEGINS_MS = 30_000;

// The downloads being tried again, each until when a second press starts
// nothing.
const retrying = new Map<string, number>();

/**
 * Starts a download that stopped or failed again from its address, as a
 * browser's Retry does. Its row stays until the new download takes its place
 * on the list (`trackDownload`'s `replaces`), so one that never gets there,
 * its save question canceled or its request failed, can be tried again.
 * `start` begins the download, from the page it started from (`from`, its
 * target) when this run still knows it, and says whether it could.
 */
export async function retryDownload(
  id: string,
  start: (
    download: BrowserDownload,
    from: string | undefined,
  ) => Promise<boolean>,
) {
  const download = list().find((each) => each.id === id);
  if (
    download === undefined ||
    running.has(id) ||
    (retrying.get(id) ?? 0) > Date.now() ||
    (download.state !== "canceled" && download.state !== "failed")
  ) {
    return;
  }
  retrying.set(id, Date.now() + RETRY_BEGINS_MS);
  let started = false;
  try {
    started = await start(download, origins.get(id)?.targetId);
  } finally {
    if (!started) {
      retrying.delete(id);
    }
  }
}

/**
 * Takes the finished downloads off the list, those that ended from `since`
 * on or every one without it, keeping the running ones.
 */
export function clearDownloads(since?: number) {
  downloads = list().filter(
    (download) =>
      running.has(download.id) ||
      (since !== undefined && endedAt(download) < since),
  );
  for (const id of origins.keys()) {
    if (!downloads.some((download) => download.id === id)) {
      origins.delete(id);
    }
  }
  changed();
}

/**
 * Takes finished downloads off the list as Activity names them: the file
 * at each path that ended from `since` to `at`, both included.
 */
export function removeDownloadsAt(
  removed: readonly { at: number; path: string; since: number }[],
) {
  const isRemoved = (download: BrowserDownload) =>
    !running.has(download.id) &&
    removed.some(
      ({ at, path, since }) =>
        download.path === path &&
        endedAt(download) >= since &&
        endedAt(download) <= at,
    );
  const kept = list().filter((download) => !isRemoved(download));
  if (kept.length === list().length) {
    return;
  }
  downloads = kept;
  for (const id of origins.keys()) {
    if (!downloads.some((download) => download.id === id)) {
      origins.delete(id);
    }
  }
  changed();
}

/** When a finished download ended, or started for one that kept no end. */
function endedAt(download: BrowserDownload): number {
  return download.endedAt ?? download.startedAt;
}

/**
 * The files the person downloaded whole from `since` to `until`, both
 * included, an agent's left out, as Activity reads them, newest first, at most `limit` (all
 * without one): where the file landed and the address it came from without
 * its query, which a signed download link keeps its key in.
 */
export function downloadsBetween({
  limit,
  since,
  until,
}: {
  limit?: number;
  since: number;
  until: number;
}): HistoryAction[] {
  const done = list().flatMap((download): HistoryAction[] => {
    const at = endedAt(download);
    if (
      download.agent === true ||
      download.state !== "completed" ||
      download.path === null ||
      at < since ||
      at > until
    ) {
      return [];
    }
    const url = pageAddress(download.url);
    return [
      {
        at: new Date(at).toISOString(),
        kind: "download",
        path: download.path,
        ...(url.startsWith("http:") || url.startsWith("https:") ? { url } : {}),
      },
    ];
  });
  const newest = done.toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return limit === undefined ? newest : newest.slice(0, limit);
}
