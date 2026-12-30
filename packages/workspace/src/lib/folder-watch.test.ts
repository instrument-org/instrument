import { writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { stopWatchingFolders, watchFolder } from "./folder-watch";
import { setWorkspaceInFront } from "./in-front";

// Every watch opened, still the system's own, with its listener kept so a
// test can report what the system would. While `system.dropsEvents`, what the
// system reports is dropped, so only the folder's regular read can hear a
// change.
type Opened = {
  closed: boolean;
  folder: string;
  listener: (event: string, filename: null | string) => void;
  /** Events the system reported to it. */
  reported: number;
};
const opened = vi.hoisted(() => [] as Opened[]);
// `onOpen` runs before a watch opens, so what it writes the watch never reports.
const system = vi.hoisted(() => ({
  dropsEvents: false,
  onOpen: undefined as ((folder: string) => void) | undefined,
}));
vi.mock(import("node:fs"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    watch: ((...args: Parameters<typeof original.watch>) => {
      const entry: Opened = {
        closed: false,
        folder: String(args[0]),
        // Every caller here passes the listener second.
        listener: args[1] as Opened["listener"],
        reported: 0,
      };
      system.onOpen?.(entry.folder);
      const watcher = original.watch(args[0], (event, filename) => {
        if (!system.dropsEvents) {
          entry.reported += 1;
          entry.listener(event, filename);
        }
      });
      opened.push(entry);
      const close = watcher.close.bind(watcher);
      watcher.close = () => {
        entry.closed = true;
        close();
      };
      return watcher;
    }) as typeof original.watch,
  };
});

/**
 * What a watch of one of the person's folders reports: real changes, by
 * anyone, once each, through a folder going away and coming back.
 */
let root: string;
let dir: string;

beforeEach(async () => {
  root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "folder-watch-")),
  );
  dir = path.join(root, "Skills");
  // The regular read runs while a window is in front.
  setWorkspaceInFront(true);
});

afterEach(async () => {
  system.dropsEvents = false;
  system.onOpen = undefined;
  setWorkspaceInFront(false);
  stopWatchingFolders();
  await fs.rm(root, { force: true, recursive: true });
});

/** Counts the changes heard, and waits for the next one. */
function listen(
  options: {
    depth?: number;
    recheckAlwaysMs?: number;
    recheckMs?: number;
  } = {},
) {
  let heard = 0;
  let waiting: (() => void) | undefined;
  const stop = watchFolder(dir, {
    ...options,
    onChange: () => {
      heard += 1;
      waiting?.();
    },
  });
  return {
    get heard() {
      return heard;
    },
    /**
     * Waits for the first read, which sets what a change is measured from and
     * opens the watchers: a file written before it is part of that, not a
     * change.
     */
    firstRead: () =>
      vi.waitFor(
        () => {
          expect(
            opened.some(({ closed, folder }) => folder === dir && !closed),
          ).toBe(true);
        },
        { interval: 5, timeout: 4000 },
      ),
    next: (timeoutMs = 4000) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error("no change heard"));
        }, timeoutMs);
        waiting = () => {
          clearTimeout(timer);
          waiting = undefined;
          resolve();
        };
      }),
    stop,
  };
}

/** Long enough for a change that should not be heard to be heard. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 250));

/**
 * Repeats `save` until the system reports an event in the watched folder. A
 * watch opened on macOS goes live a moment after `fs.watch` returns, and an
 * edit in that moment is never reported, so a test of what the watchers
 * hear starts once they do.
 */
async function untilSystemReports(save: () => Promise<void>) {
  const reported = () =>
    opened
      .filter(({ folder }) => folder.startsWith(dir))
      .reduce((sum, watcher) => sum + watcher.reported, 0);
  for (;;) {
    const before = reported();
    await save();
    try {
      await vi.waitFor(
        () => {
          expect(reported()).toBeGreaterThan(before);
        },
        { interval: 5, timeout: 250 },
      );
      return;
    } catch {
      // Saved before the watch went live: save again.
    }
  }
}

async function write(relative: string, text: string) {
  const file = path.join(dir, relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
}

describe("watchFolder", () => {
  // Only the watchers report here, and macOS hands them their events seconds
  // late on a busy computer (up to 8 seen), so this waits longer than most.
  it("hears a file saved in an item's folder, and not a save that changed nothing", async () => {
    await write("tidy/SKILL.md", "one\n");
    const watch = listen();
    await watch.firstRead();

    // The same bytes again, with a new time.
    await untilSystemReports(() => write("tidy/SKILL.md", "one\n"));
    await settled();
    expect(watch.heard).toBe(0);

    const changed = watch.next(15_000);
    await write("tidy/SKILL.md", "two\n");
    await changed;
    expect(watch.heard).toBe(1);
  }, 20_000);

  // A cloud drive makes a folder and brings what is in it later.
  it("hears a file that lands in a folder which came empty", async () => {
    await write("tidy/SKILL.md", "one\n");
    const watch = listen();
    await watch.firstRead();
    await untilSystemReports(() => write("tidy/SKILL.md", "one\n"));

    const came = path.join(dir, "brief");
    system.onOpen = (folder) => {
      if (folder === came) {
        system.dropsEvents = true;
        writeFileSync(path.join(came, "SKILL.md"), "brief\n");
      }
    };
    const changed = watch.next(15_000);
    await fs.mkdir(came);
    await expect(changed).resolves.toBeUndefined();
  }, 20_000);

  it("finds a change deeper than it watches on its regular read", async () => {
    await write("tidy/SKILL.md", "one\n");
    const watch = listen({ depth: 0, recheckMs: 300 });
    await watch.firstRead();

    const changed = watch.next();
    await write("tidy/scripts/run.sh", "echo\n");
    await expect(changed).resolves.toBeUndefined();
  });

  it("finds a deeper change behind every window as one comes forward", async () => {
    setWorkspaceInFront(false);
    await write("tidy/SKILL.md", "one\n");
    // A system event read early would find the change too, which is fine
    // but not what this checks. The short regular read would find it
    // several times over in the wait below, were it read behind every window.
    system.dropsEvents = true;
    const watch = listen({ depth: 0, recheckMs: 50 });
    await watch.firstRead();
    // Opening the watch reads the folder once more, and a change made before
    // that read is found by it.
    await settled();

    await write("tidy/scripts/run.sh", "echo\n");
    await settled();
    expect(watch.heard).toBe(0);

    const changed = watch.next();
    setWorkspaceInFront(true);
    await expect(changed).resolves.toBeUndefined();
  });

  it("finds a deeper change behind every window when asked to read always", async () => {
    setWorkspaceInFront(false);
    await write("tidy/SKILL.md", "one\n");
    const watch = listen({ depth: 0, recheckAlwaysMs: 300 });
    await watch.firstRead();

    const changed = watch.next();
    await write("tidy/scripts/run.sh", "echo\n");
    await expect(changed).resolves.toBeUndefined();
  });

  it("waits for a folder not made yet, and for one removed and made again", async () => {
    // A short read, so the test does not hang on how soon the system
    // reports a removed folder.
    const watch = listen({ recheckMs: 300 });

    const made = watch.next();
    await write("tidy/SKILL.md", "one\n");
    await made;

    const removed = watch.next();
    await fs.rm(dir, { force: true, recursive: true });
    await removed;

    const remade = watch.next();
    await write("brief/SKILL.md", "brief\n");
    await expect(remade).resolves.toBeUndefined();
  });

  it("keeps its watchers through a change, closing only a removed folder's", async () => {
    await write("tidy/SKILL.md", "one\n");
    await write("brief/SKILL.md", "brief\n");
    const watch = listen({ recheckMs: 300 });
    await watch.firstRead();
    const ours = () => opened.filter(({ folder }) => folder.startsWith(dir));
    const before = ours().length;

    const saved = watch.next();
    await write("tidy/SKILL.md", "two\n");
    await saved;
    const added = watch.next();
    await write("web/SKILL.md", "web\n");
    await added;
    expect(ours().filter(({ closed }) => closed)).toEqual([]);
    expect(ours()).toHaveLength(before + 1);

    const removed = watch.next();
    await fs.rm(path.join(dir, "brief"), { force: true, recursive: true });
    await removed;
    await settled();
    expect(
      ours()
        .filter(({ closed }) => closed)
        .map(({ folder }) => path.basename(folder)),
    ).toEqual(["brief"]);
  });

  it("skips what an install leaves", async () => {
    await write("web/SKILL.md", "web\n");
    const watch = listen({ recheckMs: 300 });
    await watch.firstRead();

    await write("web/node_modules/left-pad/index.js", "x\n");
    await write("web/.git/HEAD", "ref\n");
    await settled();
    expect(watch.heard).toBe(0);
  });

  it("keeps one watch for every listener, until the last stops", async () => {
    await write("tidy/SKILL.md", "one\n");
    // A short read, so a change the system reports late under load is
    // still heard in time.
    const first = listen({ recheckMs: 300 });
    const second = listen({ recheckMs: 300 });
    await second.firstRead();
    first.stop();

    const changed = second.next();
    await write("tidy/SKILL.md", "two\n");
    await changed;
    expect(first.heard).toBe(0);
  });

  // Windows' watch of a deleted folder names the folder itself by its
  // absolute path, as fast as it can, until closed, and never errors.
  it("hears its folder deleted while the system names it without end", async () => {
    await write("tidy/SKILL.md", "one\n");
    // Behind every window, so only the watchers report.
    setWorkspaceInFront(false);
    const watch = listen();
    await watch.firstRead();

    const removed = watch.next();
    await fs.rm(dir, { force: true, recursive: true });
    const flood = setInterval(() => {
      for (const watcher of opened) {
        if (!watcher.closed && watcher.folder.startsWith(dir)) {
          watcher.listener("rename", watcher.folder);
        }
      }
    }, 5);
    try {
      await expect(removed).resolves.toBeUndefined();
    } finally {
      clearInterval(flood);
    }
  });
});
