import type { DownloadItem } from "electron";

import { publisher } from "@/electron-main/rpc/publisher";
import { pageAddress } from "@instrument-org/shared";
import { type HistoryAction } from "@instrument-org/workspace/electron";
import {
  type BrowserDownload,
  getDownloadsStore,
} from "@/electron-main/stores/workspace/downloads";
import fs from "node:fs";
import nodePath from "node:path";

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
// The private session's transfers, as its session hands them over, and their
// ids on the list: listed in private windows alone, never saved, and gone
// from the list when the session ends. The files stay where they landed.
const privateItems = new WeakSet<DownloadItem>();
const privateIds = new Set<string>();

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
  getDownloadsStore().set(
    "downloads",
    list().filter((download) => !privateIds.has(download.id)),
  );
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
    publisher.publish("browser.downloads-changed", null);
    for (const watcher of watchers) {
      watcher();
    }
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
 * name the person gave it. Returns its id on the list.
 */
export function trackDownload(
  item: DownloadItem,
  savePath: null | string,
  {
    agent = false,
    asked = false,
    filename = item.getFilename(),
    origin = null,
  }: {
    agent?: boolean;
    asked?: boolean;
    filename?: string;
    origin?: DownloadOrigin | null;
  } = {},
): string {
  const id = crypto.randomUUID();
  const isPrivate = privateItems.has(item);
  if (isPrivate) {
    privateIds.add(id);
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
    const finished = list().filter((entry) => !running.has(entry.id));
    const dropped = new Set(finished.slice(KEEP - 1).map((entry) => entry.id));
    downloads = [download, ...list().filter((entry) => !dropped.has(entry.id))];
    changed();
  };
  if (!savePath && !asked) {
    putOnList(null);
    return id;
  }
  // The place the person picked, once the system's question is answered.
  const placed = () => item.getSavePath() || savePath;
  const listOncePlaced = () => {
    // A private session that ended while the system was still asking has
    // forgotten the download, so it never joins the list.
    const isForgotten = isPrivate && !privateIds.has(id);
    if (!listed && !isForgotten && placed()) {
      putOnList(placed());
    }
    return listed;
  };
  listOncePlaced();
  running.set(id, item);
  item.on("updated", (_event, state) => {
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
  item.once("done", (_event, state) => {
    running.delete(id);
    if (!listOncePlaced()) {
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

/**
 * Notes a transfer as the private session's, before it goes on the list
 * (`trackDownload`).
 */
export function notePrivateDownload(item: DownloadItem): void {
  privateItems.add(item);
}

/** Whether a download on the list is the private session's. */
export function isPrivateDownload(id: string): boolean {
  return privateIds.has(id);
}

/**
 * The whole list but the private session's downloads, newest first, each
 * with its transfer while it runs.
 */
export function allDownloads(): (BrowserDownload & {
  running?: DownloadItem;
})[] {
  return normalDownloads().map((download) => {
    const item = running.get(download.id);
    return item ? { ...download, running: item } : download;
  });
}

/**
 * The newest of the list, as the popover shows them, each finished download
 * saying whether its file is still where it was saved: the private session's
 * in a private window, and the rest in any other.
 */
export function listDownloads({
  isPrivate = false,
}: { isPrivate?: boolean } = {}): (BrowserDownload & {
  canResume: boolean;
  exists: boolean;
  origin?: DownloadOrigin;
  paused: boolean;
})[] {
  return list()
    .filter((download) => privateIds.has(download.id) === isPrivate)
    .slice(0, SHOWN)
    .map((download) => ({
      ...download,
      ...(origins.has(download.id) ? { origin: origins.get(download.id) } : {}),
      canResume: running.get(download.id)?.canResume() ?? false,
      paused: running.get(download.id)?.isPaused() ?? false,
      exists:
        download.state === "completed" &&
        download.path !== null &&
        fs.existsSync(download.path),
    }));
}

/** The file names of the downloads still running, newest first. */
export function runningDownloadNames(): string[] {
  return list()
    .filter((download) => running.has(download.id))
    .map((download) => download.filename);
}

/**
 * The file names of the private session's downloads still running, newest
 * first, which closing the last private window cancels.
 */
export function runningPrivateDownloadNames(): string[] {
  return list()
    .filter(
      (download) => running.has(download.id) && privateIds.has(download.id),
    )
    .map((download) => download.filename);
}

/**
 * Ends the private session's downloads, as its end does: one still running
 * is canceled, and every one goes from the list. The files stay where they
 * landed.
 */
export function forgetPrivateDownloads(): void {
  if (privateIds.size === 0) {
    return;
  }
  for (const id of privateIds) {
    running.get(id)?.cancel();
    running.delete(id);
    origins.delete(id);
  }
  downloads = list().filter((download) => !privateIds.has(download.id));
  privateIds.clear();
  changed();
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

/**
 * Starts a download that stopped or failed again from its address, the new
 * download taking its row's place, as a browser's Retry does. `start` begins
 * the download, from the page it started from (`from`, its target) when this
 * run still knows it, and says whether it could.
 */
export function retryDownload(
  id: string,
  start: (url: string, from: string | undefined) => boolean,
) {
  const download = list().find((each) => each.id === id);
  if (
    download === undefined ||
    running.has(id) ||
    (download.state !== "canceled" && download.state !== "failed")
  ) {
    return;
  }
  if (start(download.url, origins.get(id)?.targetId)) {
    removeDownload(id);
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

/** The list but the private session's downloads. */
function normalDownloads(): BrowserDownload[] {
  return list().filter((download) => !privateIds.has(download.id));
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
  const done = normalDownloads().flatMap((download): HistoryAction[] => {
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
