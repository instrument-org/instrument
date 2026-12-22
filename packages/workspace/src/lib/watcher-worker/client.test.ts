import { createHook } from "node:async_hooks";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { Worker, type WorkerOptions } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setWatcherWorkerFactory, watch } from "./client";

/** The worker as Studio starts it, from its source, which Node runs as it is. */
const startWorker = (options: WorkerOptions) =>
  new Worker(new URL("worker.ts", import.meta.url), options);

/** Counts the file system watchers opened on this thread while it runs. */
function countThisThreadsWatchers() {
  let opened = 0;
  const hook = createHook({
    init(_id, type) {
      if (type === "FSEVENTWRAP") {
        opened += 1;
      }
    },
  }).enable();
  return {
    get opened() {
      return opened;
    },
    stop: () => hook.disable(),
  };
}

/** How long a worker may take to start and answer on a busy machine. */
const WAIT = { timeout: 10_000 };

let dir: string;

beforeEach(() => {
  dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "watcher-worker-")),
  );
});

afterEach(() => {
  setWatcherWorkerFactory(undefined);
  fs.rmSync(dir, { force: true, recursive: true });
});

describe("watch with a watcher worker", () => {
  it("reports changes from the worker's thread, and none once closed", async () => {
    setWatcherWorkerFactory(startWorker);
    const watchers = countThisThreadsWatchers();
    const heard: (null | string)[] = [];
    const watcher = watch(dir, (_event, filename) => {
      heard.push(filename);
    });
    // Each write until the watch, opening in the worker, has heard one.
    await vi.waitFor(() => {
      fs.writeFileSync(path.join(dir, "notes.txt"), String(Date.now()));
      expect(heard).toContain("notes.txt");
    }, WAIT);
    watcher.close();
    heard.length = 0;
    fs.writeFileSync(path.join(dir, "later.txt"), "x");
    // A watch of its own, opened after the close, hears the write, so the
    // closed one has had its chance to.
    const after: (null | string)[] = [];
    const next = watch(dir, (_event, filename) => {
      after.push(filename);
    });
    await vi.waitFor(() => {
      fs.writeFileSync(path.join(dir, "last.txt"), String(Date.now()));
      expect(after).toContain("last.txt");
    }, WAIT);
    next.close();
    watchers.stop();
    expect(heard).toEqual([]);
    expect(watchers.opened).toBe(0);
  });

  it("throws for a folder that is not there, as fs.watch does", () => {
    setWatcherWorkerFactory(startWorker);
    expect(() => watch(path.join(dir, "missing"), () => undefined)).toThrow(
      expect.objectContaining({ code: "ENOENT" }),
    );
  });

  it("ends a watch with the error the worker's watch ended with", async () => {
    // A worker whose every watch fails as the system refusing it would.
    setWatcherWorkerFactory(
      (options) =>
        new Worker(
          `const { parentPort } = require("node:worker_threads");
          parentPort.on("message", ({ id, t }) => {
            if (t === "watch") {
              parentPort.postMessage([
                { t: "error", id, error: { code: "EPERM", message: "refused" } },
                { t: "event", id, event: "change", filename: "after.txt" },
              ]);
            }
          });`,
          { ...options, eval: true },
        ),
    );
    const heard: (null | string)[] = [];
    const errors: Error[] = [];
    watch(dir, (_event, filename) => {
      heard.push(filename);
    }).on("error", (error) => {
      errors.push(error);
    });
    await vi.waitFor(() => {
      expect(errors).toEqual([
        expect.objectContaining({ code: "EPERM", message: "refused" }),
      ]);
    }, WAIT);
    expect(heard).toEqual([]);
  });

  it("throws a failure to open at the path's next open, as fs.watch does", async () => {
    // A worker whose `fs.watch` throws at every open, as Linux's does once
    // the system's watch limit is reached.
    setWatcherWorkerFactory(
      (options) =>
        new Worker(
          `const { parentPort } = require("node:worker_threads");
          parentPort.on("message", ({ id, t }) => {
            if (t === "watch") {
              parentPort.postMessage([
                { t: "error", id, atOpen: true, error: { code: "ENOSPC", message: "no space" } },
              ]);
            }
          });`,
          { ...options, eval: true },
        ),
    );
    const errors: Error[] = [];
    watch(dir, () => undefined).on("error", (error) => {
      errors.push(error);
    });
    await vi.waitFor(() => {
      expect(errors).toHaveLength(1);
    }, WAIT);
    expect(() => watch(dir, () => undefined)).toThrow(
      expect.objectContaining({ code: "ENOSPC" }),
    );
    // Once: the open after it asks the worker again.
    const again: Error[] = [];
    watch(dir, () => undefined).on("error", (error) => {
      again.push(error);
    });
    await vi.waitFor(() => {
      expect(again).toEqual([expect.objectContaining({ code: "ENOSPC" })]);
    }, WAIT);
  });

  it("ends open watches when the worker stops on its own, and opens later ones on this thread", async () => {
    setWatcherWorkerFactory(
      (options) =>
        new Worker(
          `require("node:worker_threads").parentPort.once("message", () => process.exit(1));`,
          { ...options, eval: true },
        ),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const errors: Error[] = [];
    watch(dir, () => undefined).on("error", (error) => {
      errors.push(error);
    });
    await vi.waitFor(() => {
      expect(errors).toEqual([
        expect.objectContaining({ message: "The watcher worker stopped" }),
      ]);
    }, WAIT);
    const watchers = countThisThreadsWatchers();
    watch(dir, () => undefined).close();
    watchers.stop();
    expect(watchers.opened).toBe(1);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("lets the process end while its only watch is not persistent", async () => {
    const client = pathToFileURL(path.join(import.meta.dirname, "client.ts"));
    const worker = new URL("worker.ts", import.meta.url);
    const script = path.join(dir, "watch-once.mjs");
    fs.writeFileSync(
      script,
      `import { Worker } from "node:worker_threads";
      import { setWatcherWorkerFactory, watch } from ${JSON.stringify(client.href)};
      setWatcherWorkerFactory((options) => new Worker(new URL(${JSON.stringify(worker.href)}), options));
      watch(${JSON.stringify(dir)}, { persistent: false }, () => undefined);`,
    );
    // Within the time limit, and with the watch in the worker: a worker that
    // failed to start says so on stderr.
    await expect(
      promisify(execFile)(process.execPath, [script], { timeout: 30_000 }),
    ).resolves.toEqual({ stderr: "", stdout: "" });
  }, 30_000);
});
