import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { afterFolderAppears } from "./folder-appears";

// A parent watcher that never reports anything, as one whose stream had not
// started yet when the folder was made, or one that failed.
// A test can still call its listener by hand.
type DeafWatcher = EventEmitter & {
  closed: boolean;
  listener: (event: string, filename: null | string) => void;
};
const deaf = vi.hoisted(() => ({ on: false, watchers: [] as DeafWatcher[] }));
vi.mock(import("node:fs"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    watch: ((...args: Parameters<typeof original.watch>) => {
      if (!deaf.on) {
        return original.watch(...args);
      }
      const watcher: DeafWatcher = Object.assign(new EventEmitter(), {
        close: () => {
          watcher.closed = true;
        },
        closed: false,
        // Every caller here passes the listener second.
        listener: args[1] as DeafWatcher["listener"],
      });
      deaf.watchers.push(watcher);
      return watcher;
    }) as typeof original.watch,
  };
});

let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "folder-appears-"));
  deaf.on = true;
  deaf.watchers = [];
  // The look every second, run on demand.
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
});

afterEach(async () => {
  vi.useRealTimers();
  deaf.on = false;
  await fs.rm(root, { force: true, recursive: true });
});

it("finds a folder its parent's watcher never reported", async () => {
  const dir = path.join(root, "Skills");
  const appeared = vi.fn();
  const stop = afterFolderAppears(dir, appeared);
  try {
    await fs.mkdir(dir);
    expect(appeared).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(appeared).toHaveBeenCalledOnce();
  } finally {
    stop();
  }
});

it("keeps looking once its parent's watcher fails", async () => {
  const dir = path.join(root, "Memory");
  const appeared = vi.fn();
  const stop = afterFolderAppears(dir, appeared);
  try {
    deaf.watchers[0]?.emit("error", new Error("watcher failed"));
    await fs.mkdir(dir);
    expect(appeared).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(appeared).toHaveBeenCalledOnce();
  } finally {
    stop();
  }
});

// Windows' watch of a deleted folder names the folder itself by its absolute
// path, as fast as it can, and never errors.
it("closes its parent's watch once the parent is deleted, and keeps looking", async () => {
  const parent = path.join(root, "workspace");
  await fs.mkdir(parent);
  const dir = path.join(parent, "Memory");
  const appeared = vi.fn();
  const stop = afterFolderAppears(dir, appeared);
  try {
    await fs.rm(parent, { recursive: true });
    deaf.watchers[0]?.listener("rename", parent);
    expect(deaf.watchers[0]?.closed).toBe(true);
    await fs.mkdir(dir, { recursive: true });
    vi.advanceTimersByTime(1000);
    expect(appeared).toHaveBeenCalledOnce();
  } finally {
    stop();
  }
});
