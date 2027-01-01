import { watch as fsWatch } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { type ComputerFolder, type ComputerFolderEvent } from "./computer";
import { applyFolderPatch } from "./computer-folder-patch";
import { liveComputerFolder } from "./live-computer-folder";

const { chatId } = createMockChatConfig(
  ChatIdSchema.parse("live-computer-folder"),
);

/** Long enough that a test's change is heard by the watch, not found by the check. */
const QUIET = {
  checkMs: 60_000,
  mostWaitMs: 300,
  pollMs: 60_000,
  settleMs: 40,
};

let folder: string;
let stops: (() => Promise<void>)[] = [];

beforeEach(async () => {
  folder = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "live-computer-folder-")),
  );
});

afterEach(async () => {
  await Promise.all(stops.map((stop) => stop()));
  stops = [];
  await fs.rm(folder, { force: true, recursive: true });
});

/**
 * Makes and removes a file until the system reports it. macOS starts a
 * watch's stream some time after `fs.watch` returns, longer on a busy
 * computer, and never reports a change made before that.
 */
async function untilReported(reported: () => number) {
  const probe = path.join(folder, ".probe");
  while (reported() === 0) {
    await fs.writeFile(probe, "");
    await fs.rm(probe);
    await vi
      .waitFor(() => expect(reported()).toBeGreaterThan(0), {
        interval: 5,
        timeout: 250,
      })
      .catch(() => undefined);
  }
}

/**
 * A live listing of the test's folder, with the folder as the events so far
 * make it, and each event kept.
 */
async function follow(
  options: Partial<Parameters<typeof liveComputerFolder>[0]> = {},
  { waitForWatch = options.watch === undefined } = {},
) {
  const controller = new AbortController();
  /** Events the system reported to the folder's watch. */
  let reported = 0;
  const events = liveComputerFolder({
    chatId,
    files: {},
    path: folder,
    signal: controller.signal,
    timing: QUIET,
    watch: (dir, listener) =>
      fsWatch(dir, (event, filename) => {
        reported += 1;
        listener(event, filename);
      }),
    ...options,
  });
  const state: { events: ComputerFolderEvent[]; folder?: ComputerFolder } = {
    events: [],
  };
  let pending: Promise<IteratorResult<ComputerFolderEvent>> | undefined;
  const take = async () => {
    pending ??= events.next();
    const result = await pending;
    pending = undefined;
    if (result.done) {
      throw new Error("the listing ended");
    }
    state.events.push(result.value);
    state.folder = applyFolderPatch(state.folder, result.value);
  };
  stops.push(async () => {
    controller.abort();
    await pending?.catch(() => undefined);
    await events.return(undefined);
  });
  await take();
  pending = events.next();
  // It can fail before a test takes it, which `take` still hands on.
  pending.catch(() => undefined);
  if (waitForWatch) {
    await (options.watch
      ? new Promise((resolve) => setTimeout(resolve, 300))
      : untilReported(() => reported));
  }
  return {
    names: () =>
      state.folder?.kind === "listing"
        ? state.folder.entries.map((entry) => entry.name)
        : [],
    state,
    /** Takes events until `done` holds for the folder they make. */
    async until(done: (folder: ComputerFolder | undefined) => boolean) {
      const deadline = Date.now() + 15_000;
      while (!done(state.folder)) {
        if (Date.now() > deadline) {
          throw new Error(`gave up waiting: ${JSON.stringify(state.folder)}`);
        }
        await take();
      }
    },
    take,
  };
}

/** A watch the test speaks for, counting how often it was opened and closed. */
function standIn() {
  const watch = {
    closed: 0,
    opened: 0,
    say: (_filename: null | string) => {},
  };
  return {
    watch,
    option: (
      _dir: string,
      listener: (event: string, filename: null | string) => void,
    ) => {
      watch.opened += 1;
      watch.say = (filename) => listener("rename", filename);
      return {
        close: () => {
          watch.closed += 1;
        },
        on: () => undefined,
      };
    },
  };
}

const entry = (shown: ComputerFolder | undefined, name: string) =>
  shown?.kind === "listing"
    ? shown.entries.find((candidate) => candidate.name === name)
    : undefined;

// macOS hands a file watch its events late on a busy computer, past the
// default five seconds, so these wait longer than one turn of the suite.
describe("liveComputerFolder", { timeout: 20_000 }, () => {
  it("sends the folder whole, then a new file as one entry", async () => {
    await fs.writeFile(path.join(folder, "existing.txt"), "a");
    const live = await follow();
    expect(live.state.events[0]?.kind).toBe("snapshot");
    expect(live.names()).toEqual(["existing.txt"]);

    await fs.writeFile(path.join(folder, "new.txt"), "x");
    await live.until((now) => entry(now, "new.txt") !== undefined);

    const patch = live.state.events.at(-1);
    expect(patch?.kind).toBe("patch");
    expect(
      patch?.kind === "patch" && patch.upserts.map((upsert) => upsert.name),
    ).toEqual(["new.txt"]);
    expect(live.state.folder).toMatchObject({ total: 2 });
  });

  it("sends a file being written with its new size", async () => {
    await fs.writeFile(path.join(folder, "growing.txt"), "a");
    const live = await follow();
    await fs.appendFile(path.join(folder, "growing.txt"), "more");
    await live.until((now) => entry(now, "growing.txt")?.size === 5);
    expect(entry(live.state.folder, "growing.txt")?.size).toBe(5);
  });

  it("takes out a file removed, and counts one fewer", async () => {
    await fs.writeFile(path.join(folder, "a.txt"), "a");
    await fs.writeFile(path.join(folder, "b.txt"), "b");
    const live = await follow();
    await fs.rm(path.join(folder, "a.txt"));
    await live.until((now) => entry(now, "a.txt") === undefined);
    expect(live.names()).toEqual(["b.txt"]);
    expect(live.state.folder).toMatchObject({ total: 1 });
  });

  it("follows a rename and a save made through a temporary file", async () => {
    await fs.writeFile(path.join(folder, "draft.txt"), "a");
    await fs.writeFile(path.join(folder, "notes.txt"), "a");
    const live = await follow();
    await fs.rename(
      path.join(folder, "draft.txt"),
      path.join(folder, "final.txt"),
    );
    await fs.writeFile(path.join(folder, ".notes.tmp"), "saved");
    await fs.rename(
      path.join(folder, ".notes.tmp"),
      path.join(folder, "notes.txt"),
    );
    await live.until(
      (now) =>
        entry(now, "final.txt") !== undefined &&
        entry(now, "notes.txt")?.size === 5,
    );
    expect(live.names()).toEqual(["final.txt", "notes.txt"]);
  });

  it("takes in a burst too large to name by reading the folder whole", async () => {
    const names = Array.from(
      { length: 600 },
      (_, index) => `burst-${index}.txt`,
    );
    await Promise.all(
      names.map((name) => fs.writeFile(path.join(folder, name), "x")),
    );
    // A folder changed as it was first read is read whole once; this one
    // was changed long before.
    const before = new Date(Date.now() - 60_000);
    await fs.utimes(folder, before, before);
    const { option, watch } = standIn();
    const live = await follow({ watch: option });
    await Promise.all(
      names.map((name) => fs.appendFile(path.join(folder, name), "y")),
    );
    // One name past the 500 a burst keeps: the files changed but never named
    // are seen only by reading the folder whole.
    for (const name of names.slice(0, 501)) {
      watch.say(name);
    }
    await live.until(
      (now) =>
        now?.kind === "listing" &&
        now.entries.length === 600 &&
        now.entries.every((each) => each.size === 2),
    );
    expect(live.state.folder).toMatchObject({ total: 600 });
  });

  it("looks at a changed Finder alias again as what it leads to", async () => {
    const original = path.join(folder, "report.txt");
    const alias = path.join(folder, "report alias");
    await fs.writeFile(original, "a");
    // An alias is a bookmark file, which begins with its magic.
    await fs.writeFile(alias, "book\0\0\0\0mark");
    // A folder changed as it was first read is read whole once.
    const before = new Date(Date.now() - 60_000);
    await fs.utimes(folder, before, before);
    const { option, watch } = standIn();
    const live = await follow({
      files: {
        finderEntries: () =>
          Promise.resolve([{ alias: true, name: "report alias" }]),
        resolveAlias: (at) =>
          Promise.resolve(at === alias ? original : undefined),
      },
      watch: option,
    });
    expect(entry(live.state.folder, "report alias")?.size).toBe(1);

    await fs.appendFile(original, "more");
    watch.say("report alias");
    await live.take();

    expect(entry(live.state.folder, "report alias")?.size).toBe(5);
  });

  it("ends with the error a read gives once the folder is removed", async () => {
    await fs.writeFile(path.join(folder, "a.txt"), "a");
    const live = await follow();
    await fs.rm(folder, { recursive: true });
    await expect(live.until(() => false)).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  describe("what a watch can do wrong", () => {
    it("reads the folder whole when the system loses the names", async () => {
      const { option, watch } = standIn();
      const live = await follow({ watch: option });
      await fs.writeFile(path.join(folder, "unheard.txt"), "x");
      watch.say(null);
      await live.until((now) => entry(now, "unheard.txt") !== undefined);
      expect(entry(live.state.folder, "unheard.txt")).toBeDefined();
    });

    it("closes the watch at once when the system names the folder itself, then watches again", async () => {
      const { option, watch } = standIn();
      const live = await follow({ watch: option });
      await fs.writeFile(path.join(folder, "after.txt"), "x");
      // Windows names a removed folder by its full path, as fast as it can.
      watch.say(folder);
      expect(watch.closed).toBe(1);
      await live.until((now) => entry(now, "after.txt") !== undefined);
      // The loop opens the watch again on its way to the next event.
      live.take().catch(() => undefined);
      await expect.poll(() => watch.opened).toBe(2);
    });

    it("finds what a silent watch missed by looking at the folder, and watches it again", async () => {
      const { option, watch } = standIn();
      // The file is written once the watch is open, so the look on the clock
      // is what finds it and opens the watch again.
      const live = await follow(
        { timing: { ...QUIET, checkMs: 100 }, watch: option },
        { waitForWatch: true },
      );
      await fs.writeFile(path.join(folder, "missed.txt"), "x");
      await live.until((now) => entry(now, "missed.txt") !== undefined);
      expect(entry(live.state.folder, "missed.txt")).toBeDefined();
      live.take().catch(() => undefined);
      await expect.poll(() => watch.opened).toBe(2);
    });

    it("reads a folder whole on a clock when it cannot be watched", async () => {
      const live = await follow({
        timing: { ...QUIET, pollMs: 100 },
        watch: () => {
          throw Object.assign(new Error("too many watches"), {
            code: "EMFILE",
          });
        },
      });
      await fs.writeFile(path.join(folder, "polled.txt"), "x");
      await live.until((now) => entry(now, "polled.txt") !== undefined);
      expect(entry(live.state.folder, "polled.txt")).toBeDefined();
    });
  });
});
