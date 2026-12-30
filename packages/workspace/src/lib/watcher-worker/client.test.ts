import { createHook } from "node:async_hooks";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { Worker, type WorkerOptions } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  MOST_WATCHER_WORKER_RESTARTS,
  setWatcherWorkerFactory,
  watch,
  type WatcherWorkerFactory,
  withoutWatchesIn,
} from "./client";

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

  it("ends a watch of a folder that is not there with ENOENT, and watches it once it is made", async () => {
    setWatcherWorkerFactory(startWorker);
    const missing = path.join(dir, "missing");
    const errors: Error[] = [];
    // Nothing looks at the folder on this thread, so nothing throws here.
    watch(missing, () => undefined).on("error", (error) => {
      errors.push(error);
    });
    await vi.waitFor(() => {
      expect(errors).toEqual([expect.objectContaining({ code: "ENOENT" })]);
    }, WAIT);
    fs.mkdirSync(missing);
    const heard: (null | string)[] = [];
    const made = watch(missing, (_event, filename) => {
      heard.push(filename);
    });
    await vi.waitFor(() => {
      fs.writeFileSync(path.join(missing, "notes.txt"), String(Date.now()));
      expect(heard).toContain("notes.txt");
    }, WAIT);
    made.close();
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

  it("ends open watches when the worker stops on its own, and starts another for the next watch", async () => {
    let started = 0;
    setWatcherWorkerFactory((options) => {
      started += 1;
      // The first worker ends at its first message; the next one is real.
      return started === 1
        ? new Worker(
            `require("node:worker_threads").parentPort.once("message", () => process.exit(1));`,
            { ...options, eval: true },
          )
        : startWorker(options);
    });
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
    const heard: (null | string)[] = [];
    const next = watch(dir, (_event, filename) => {
      heard.push(filename);
    });
    await vi.waitFor(() => {
      fs.writeFileSync(path.join(dir, "notes.txt"), String(Date.now()));
      expect(heard).toContain("notes.txt");
    }, WAIT);
    next.close();
    watchers.stop();
    expect(started).toBe(2);
    expect(watchers.opened).toBe(0);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it.each<[string, WatcherWorkerFactory]>([
    [
      "stops on its own",
      (options) =>
        new Worker(
          `require("node:worker_threads").parentPort.once("message", () => process.exit(1));`,
          { ...options, eval: true },
        ),
    ],
    [
      "cannot start",
      () => {
        throw new Error("no worker here");
      },
    ],
  ])(
    "throws at every watch once the worker %s too often, opening none on this thread",
    async (_name, start) => {
      let started = 0;
      setWatcherWorkerFactory((options) => {
        started += 1;
        return start(options);
      });
      const warn = vi
        .spyOn(console, "warn")
        .mockImplementation(() => undefined);
      const watchers = countThisThreadsWatchers();
      // Each watch either throws or ends with an error, as a stopped worker's do.
      const opens = async () => {
        try {
          const watcher = watch(dir, () => undefined);
          await new Promise<void>((resolve) => {
            watcher.on("error", () => {
              resolve();
            });
          });
        } catch {
          // Could not start.
        }
      };
      for (let open = 0; open <= MOST_WATCHER_WORKER_RESTARTS; open += 1) {
        await opens();
      }
      expect(() => watch(dir, () => undefined)).toThrow(
        `Folder watches are off: the watcher worker stopped ${MOST_WATCHER_WORKER_RESTARTS + 1} times`,
      );
      watchers.stop();
      expect(started).toBe(MOST_WATCHER_WORKER_RESTARTS + 1);
      expect(watchers.opened).toBe(0);
      expect(warn).toHaveBeenCalledTimes(MOST_WATCHER_WORKER_RESTARTS + 1);
      warn.mockRestore();
    },
  );

  it("keeps a folder and what is in it unwatched until the move is over, and leaves the others", async () => {
    setWatcherWorkerFactory(startWorker);
    const work = path.join(dir, "work");
    const inside = path.join(work, "site");
    const beside = path.join(dir, "work-2");
    fs.mkdirSync(inside, { recursive: true });
    fs.mkdirSync(beside);
    const heard: string[] = [];
    // As the owners do: a watch that ends is set up again at once.
    const ended: string[] = [];
    const follow = (folder: string) => {
      const name = path.basename(folder);
      watch(folder, () => {
        heard.push(name);
      }).on("error", () => {
        ended.push(name);
        if (!ended.slice(0, -1).includes(name)) {
          follow(folder);
        }
      });
    };
    const hears = async (folder: string) => {
      await vi.waitFor(() => {
        fs.writeFileSync(path.join(folder, "notes.txt"), String(Date.now()));
        expect(heard).toContain(path.basename(folder));
      }, WAIT);
    };
    follow(work);
    follow(inside);
    follow(beside);
    await hears(inside);

    await withoutWatchesIn(work, async () => {
      heard.length = 0;
      // One asked for during the move, as a tab opened just then would.
      follow(inside);
      fs.writeFileSync(path.join(inside, "during.txt"), "x");
      // Heard in the worker after the write above, so a watch of `site` open there would have been too.
      await hears(beside);
      expect(heard).not.toContain("site");
      expect(ended).toEqual([]);
      fs.rmSync(inside, { recursive: true });
    });

    // Told now, the owner of the one whose folder is still there hears again, and the others end.
    expect(ended).toEqual(["work", "site"]);
    await hears(work);
    await vi.waitFor(() => {
      expect(ended).toEqual(["work", "site", "site", "site"]);
    }, WAIT);
  });

  it("stops waiting for watches to close when the worker stops", async () => {
    // A worker that ends when asked to settle.
    setWatcherWorkerFactory(
      (options) =>
        new Worker(
          `require("node:worker_threads").parentPort.on("message", ({ t }) => {
            if (t === "settle") process.exit(1);
          });`,
          { ...options, eval: true },
        ),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    watch(dir, () => undefined).on("error", () => undefined);
    await expect(
      withoutWatchesIn(dir, () => Promise.resolve("moved")),
    ).resolves.toBe("moved");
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
