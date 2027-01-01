import type { DownloadItem } from "electron";

import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { needsSpace, SPACE_CHECK_MS, watchSpace } from "./download-space";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** A download interrupted at `received` of `total` bytes, on a disk with `free` left. */
async function interrupted({
  free,
  received,
  total,
}: {
  free: number;
  received: number;
  total: number;
}) {
  const disk = { bavail: free, blocks: 1_000_000_000, bsize: 1 };
  // Only the members read are given.
  vi.spyOn(fs, "statfs").mockImplementation((() =>
    Promise.resolve(disk)) as unknown as typeof fs.statfs);
  const emitter = new EventEmitter();
  const resume = vi.fn();
  // A plain emitter stands in for Electron's, whose `on` is typed per event.
  const item = Object.assign(emitter, {
    canResume: () => true,
    getReceivedBytes: () => received,
    getTotalBytes: () => total,
    isPaused: () => false,
    resume,
  }) as unknown as DownloadItem;
  const onChange = vi.fn();
  watchSpace(item, { folder: () => "/downloads", onChange });
  emitter.emit("updated", {}, "interrupted");
  await vi.advanceTimersByTimeAsync(0);
  return { disk, emitter, item, onChange, resume };
}

it("resumes a download its full disk stopped once there is room for the rest", async () => {
  const { disk, item, onChange, resume } = await interrupted({
    free: 599,
    received: 400,
    total: 1000,
  });
  expect(needsSpace(item)).toBe(true);
  expect(onChange).toHaveBeenCalledOnce();

  await vi.advanceTimersByTimeAsync(SPACE_CHECK_MS * 3);
  expect(resume).not.toHaveBeenCalled();

  disk.bavail = 600;
  await vi.advanceTimersByTimeAsync(SPACE_CHECK_MS);
  expect(needsSpace(item)).toBe(false);
  expect(resume).toHaveBeenCalledOnce();
});

it("leaves one its connection dropped to the retries, its disk not full", async () => {
  // Less than the rest of the file, though macOS may have more to clear.
  const { item, onChange, resume } = await interrupted({
    free: 8_000_000_000,
    received: 1_000_000_000,
    total: 20_000_000_000,
  });
  await vi.advanceTimersByTimeAsync(SPACE_CHECK_MS * 3);
  expect(needsSpace(item)).toBe(false);
  expect(onChange).not.toHaveBeenCalled();
  expect(resume).not.toHaveBeenCalled();
});

it("takes a disk with a megabyte left as full for a download of unknown size", async () => {
  const { item } = await interrupted({
    free: 1_200_000,
    received: 5_000_000,
    total: 0,
  });
  expect(needsSpace(item)).toBe(true);
});

it("stops looking once the download is canceled", async () => {
  const { disk, emitter, resume } = await interrupted({
    free: 0,
    received: 400,
    total: 1000,
  });
  emitter.emit("done", {}, "cancelled");
  disk.bavail = 1000;
  await vi.advanceTimersByTimeAsync(SPACE_CHECK_MS * 2);
  expect(resume).not.toHaveBeenCalled();
});
