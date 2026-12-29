import {
  BOOKMARKS_CHANNEL,
  type BookmarkOpBatch,
  type BookmarksSnapshot,
} from "@/shared/bookmarks";
import { newDeviceId } from "@instrument-org/workspace/device";
import { openSyncedStore } from "@instrument-org/workspace/synced-stores";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createBookmarkStore } from "./bookmark-store";
import { openBookmarks, serveBookmarks } from "./serve-bookmarks";

/** What main answers a window by, as `ipcMain` hands it over. */
type Handler = (event: { returnValue?: unknown }, batch?: unknown) => unknown;

const main = vi.hoisted(() => ({
  folder: "",
  handlers: new Map<string, Handler>(),
  told: [] as BookmarksSnapshot[],
}));

vi.mock("electron", () => ({
  BrowserWindow: {
    getAllWindows: () => [
      {
        isDestroyed: () => false,
        webContents: {
          send: (_channel: string, snapshot: BookmarksSnapshot) => {
            main.told.push(snapshot);
          },
        },
      },
    ],
  },
  ipcMain: {
    handle: (channel: string, handler: Handler) => {
      main.handlers.set(channel, handler);
    },
    on: (channel: string, handler: Handler) => {
      main.handlers.set(channel, handler);
    },
  },
}));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  getWorkspaceFolder: () => main.folder,
  workspaceMachineDir: () => path.join(main.folder, "machine"),
}));
// The workspace's own devices folder, with no local copy between.
vi.mock("@/electron-main/lib/main-place", () => ({
  mainDevicesFolder: () => ({
    devicesDir: workspaceLayout(main.folder).devicesDir,
  }),
  mainStoreFolders: () => ({
    devicesDir: workspaceLayout(main.folder).devicesDir,
  }),
}));
/** Which of a launch's writes of bookmarks fails, counted from 1; none where it is 0. */
const disk = vi.hoisted(() => ({ failsAt: 0 }));
vi.mock("@instrument-org/workspace/synced-stores", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("@instrument-org/workspace/synced-stores")
    >();
  return {
    ...real,
    openSyncedStore: async (
      options: Parameters<typeof real.openSyncedStore>[0],
    ) => {
      const store = await real.openSyncedStore(options);
      let writes = 0;
      return {
        ...store,
        apply: async (ops: Parameters<typeof store.apply>[0]) => {
          writes += 1;
          if (writes === disk.failsAt) {
            throw new Error("ENOSPC");
          }
          await store.apply(ops);
        },
      };
    },
  };
});
vi.mock("../lib/electron-logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const HERE = newDeviceId();
const THERE = newDeviceId();
const KEPT = {
  id: "kept",
  order: 0,
  title: "Trip plans",
  url: "https://trip.example/",
};

/** Lets a read waiting on a FIFO end, where one is waiting; none is fine. */
function endWaitingRead(fifo: string) {
  try {
    fs.closeSync(
      fs.openSync(fifo, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK),
    );
  } catch {
    // No read is waiting on it.
  }
}

let cleanUp: (() => void) | undefined;
afterEach(() => {
  cleanUp?.();
  cleanUp = undefined;
  disk.failsAt = 0;
});

/** What another device wrote: its file of the bookmarks, with `KEPT` in it. */
async function anotherDevicesFile() {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "bookmarks-there-"));
  const synced = await openSyncedStore({
    device: THERE,
    devicesDir: scratch,
    domain: "bookmarks",
    watch: false,
  });
  await createBookmarkStore({ onChange: () => undefined, store: synced }).apply(
    { client: "there", ops: [{ bookmark: KEPT, type: "add" }], seq: 1 },
  );
  synced.close();
  const [name] = fs.readdirSync(path.join(scratch, THERE));
  const bytes = fs.readFileSync(path.join(scratch, THERE, name ?? ""));
  fs.rmSync(scratch, { force: true, recursive: true });
  return { bytes, name: name ?? "" };
}

describe("bookmarks a window asks for before they are read", () => {
  // Windows has no FIFO a path names.
  it.skipIf(process.platform === "win32")(
    "are none, marked loading, and a change waits for the read",
    async () => {
      main.folder = fs.realpathSync(
        fs.mkdtempSync(path.join(os.tmpdir(), "bookmarks-held-")),
      );
      const { devicesDir } = workspaceLayout(main.folder);
      const { bytes, name } = await anotherDevicesFile();
      // The other device's file a FIFO, so reading it waits until it is
      // written, as a synced folder's file can after a restart. Opening waits
      // on another device's file for 10 s at most, far longer than this holds
      // it; this device's own file would hold it for good, but every write
      // after the read goes to it.
      const fifo = path.join(devicesDir, THERE, name);
      fs.mkdirSync(path.dirname(fifo), { recursive: true });
      execFileSync("mkfifo", [fifo]);
      cleanUp = () => {
        endWaitingRead(fifo);
        fs.rmSync(main.folder, { force: true, recursive: true });
      };
      const ownFile = path.join(devicesDir, HERE, name);

      serveBookmarks();
      const opening = openBookmarks(HERE);
      const load = () => {
        const event: { returnValue?: unknown } = {};
        main.handlers.get(BOOKMARKS_CHANNEL.load)?.(event);
        return event.returnValue as BookmarksSnapshot;
      };
      expect(load()).toEqual({
        acks: {},
        bookmarks: [],
        folders: [],
        loading: true,
      });

      const batch: BookmarkOpBatch = {
        client: "window",
        ops: [
          {
            bookmark: {
              id: "new",
              order: 1,
              title: "New",
              url: "https://new.example/",
            },
            type: "add",
          },
        ],
        seq: 1,
      };
      let isApplied = false;
      const applying = Promise.resolve(
        main.handlers.get(BOOKMARKS_CHANNEL.apply)?.({}, batch),
      ).then(() => {
        isApplied = true;
      });
      await sleep(50);
      // Held: nothing written, nothing told, the read still waiting.
      expect(isApplied).toBe(false);
      expect(fs.existsSync(ownFile)).toBe(false);
      expect(main.told).toEqual([]);
      expect(load().loading).toBe(true);

      await fs.promises.writeFile(fifo, bytes);
      await opening;
      await applying;

      const read = load();
      expect(read.loading).toBeUndefined();
      expect(read.bookmarks.map((each) => each.id)).toEqual(["kept", "new"]);
      expect(main.told.map((each) => each.bookmarks.length)).toEqual([1, 2]);
      expect(main.told.every((each) => each.loading === undefined)).toBe(true);
      expect(fs.readFileSync(ownFile, "utf8")).toContain(
        "https://new.example/",
      );
    },
  );
});

/**
 * A launch of main's bookmarks in fresh modules, as far as its windows'
 * changes: served, and its start under way until `started` settles.
 */
async function launch(started: Promise<void>) {
  vi.resetModules();
  const bookmarks = await import("./serve-bookmarks");
  const run = await import("@/electron-main/lib/workspace-run");
  bookmarks.serveBookmarks();
  const handler = main.handlers.get(BOOKMARKS_CHANNEL.apply);
  run.noteStarting(started);
  return {
    apply: (batch: BookmarkOpBatch) => handler?.({}, batch),
    bookmarks,
  };
}

describe("a window's changes sent while a launch's upgrades run, and the app quits", () => {
  it("are applied by the next launch once its bookmarks are open", async () => {
    main.folder = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "bookmarks-waiting-")),
    );
    cleanUp = () => {
      fs.rmSync(main.folder, { force: true, recursive: true });
    };
    // A quit approved during the upgrades: the start never settles.
    const first = await launch(new Promise<void>(() => undefined));
    void first.apply({
      client: "window",
      ops: [{ bookmark: KEPT, type: "add" }],
      seq: 1,
    });

    const second = await launch(Promise.resolve());
    await second.bookmarks.openBookmarks(HERE);

    const { bookmarks } = await second.bookmarks.readBookmarks();
    expect(bookmarks.bookmarks.map((each) => each.title)).toEqual([
      "Trip plans",
    ]);
    expect(
      fs.readdirSync(
        path.join(main.folder, "machine", "waiting-ops", "bookmarks"),
      ),
    ).toEqual([]);
  });

  it("are kept for the next launch where this one's start ended before they opened", async () => {
    main.folder = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "bookmarks-waiting-")),
    );
    cleanUp = () => {
      fs.rmSync(main.folder, { force: true, recursive: true });
    };
    const first = await launch(Promise.resolve());
    await expect(
      first.apply({
        client: "window",
        ops: [{ bookmark: KEPT, type: "add" }],
        seq: 1,
      }),
    ).resolves.toBeUndefined();

    const second = await launch(Promise.resolve());
    await second.bookmarks.openBookmarks(HERE);
    const { bookmarks } = await second.bookmarks.readBookmarks();
    expect(bookmarks.bookmarks.map((each) => each.title)).toEqual([
      "Trip plans",
    ]);
  });

  it("are all there after a launch that could make only some of its writes", async () => {
    main.folder = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "bookmarks-waiting-")),
    );
    cleanUp = () => {
      fs.rmSync(main.folder, { force: true, recursive: true });
    };
    // Kept a second before the next launch writes them.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() - 1000);
    const first = await launch(new Promise<void>(() => undefined));
    void first.apply({
      client: "window",
      ops: [{ bookmark: KEPT, type: "add" }],
      seq: 1,
    });
    void first.apply({
      client: "window",
      ops: [{ id: KEPT.id, title: "Rome", type: "rename" }],
      seq: 2,
    });
    vi.restoreAllMocks();

    disk.failsAt = 2;
    const second = await launch(Promise.resolve());
    await second.bookmarks.openBookmarks(HERE);
    disk.failsAt = 0;
    const third = await launch(Promise.resolve());
    await third.bookmarks.openBookmarks(HERE);

    const { bookmarks } = await third.bookmarks.readBookmarks();
    expect(bookmarks.bookmarks.map((each) => each.title)).toEqual(["Rome"]);
  });

  it("leave a folder removed here, and what is in it, where another device kept a bookmark in it since", async () => {
    main.folder = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "bookmarks-waiting-")),
    );
    let thereNow = Date.now();
    const there = createBookmarkStore({
      onChange: () => undefined,
      store: await openSyncedStore({
        device: THERE,
        devicesDir: workspaceLayout(main.folder).devicesDir,
        domain: "bookmarks",
        now: () => thereNow,
        watch: false,
      }),
    });
    await there.apply({
      client: "there",
      ops: [
        {
          folder: { id: "trips", order: 0, title: "Trips" },
          type: "addFolder",
        },
        { bookmark: { ...KEPT, folder: "trips" }, type: "add" },
      ],
      seq: 1,
    });
    cleanUp = () => {
      there.close();
      fs.rmSync(main.folder, { force: true, recursive: true });
    };
    const first = await launch(new Promise<void>(() => undefined));
    void first.apply({
      client: "window",
      ops: [{ id: "trips", type: "remove" }],
      seq: 1,
    });
    thereNow = Date.now() + 60_000;
    await there.apply({
      client: "there",
      ops: [
        { bookmark: { ...KEPT, folder: "trips", id: "since" }, type: "add" },
      ],
      seq: 2,
    });

    const second = await launch(Promise.resolve());
    await second.bookmarks.openBookmarks(HERE);

    const { bookmarks } = await second.bookmarks.readBookmarks();
    expect(bookmarks.folders.map(({ id }) => id)).toEqual(["trips"]);
    expect(bookmarks.bookmarks.map(({ id }) => id)).toEqual(["kept", "since"]);
  });

  it("leave a bookmark changed since on another device as that device left it", async () => {
    main.folder = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "bookmarks-waiting-")),
    );
    const { devicesDir } = workspaceLayout(main.folder);
    // The other device's clock, which it stamps each change with.
    let thereNow = Date.now();
    const there = createBookmarkStore({
      onChange: () => undefined,
      store: await openSyncedStore({
        device: THERE,
        devicesDir,
        domain: "bookmarks",
        now: () => thereNow,
        watch: false,
      }),
    });
    await there.apply({
      client: "there",
      ops: [{ bookmark: KEPT, type: "add" }],
      seq: 1,
    });
    cleanUp = () => {
      there.close();
      fs.rmSync(main.folder, { force: true, recursive: true });
    };
    const first = await launch(new Promise<void>(() => undefined));
    void first.apply({
      client: "window",
      ops: [{ id: KEPT.id, title: "From the Mac", type: "rename" }],
      seq: 1,
    });
    // The other device renamed it after the Mac's change was made.
    thereNow = Date.now() + 60_000;
    await there.apply({
      client: "there",
      ops: [{ id: KEPT.id, title: "From the phone", type: "rename" }],
      seq: 2,
    });

    const second = await launch(Promise.resolve());
    await second.bookmarks.openBookmarks(HERE);

    const { bookmarks } = await second.bookmarks.readBookmarks();
    expect(bookmarks.bookmarks.map((each) => each.title)).toEqual([
      "From the phone",
    ]);
  });
});
