import {
  type AbsolutePath,
  type BrowserTargetId,
  browserTargetOf,
  ChatIdSchema,
  StoreId,
} from "@instrument-org/workspace/schemas";
import type { DownloadItem, Session, WebContents } from "electron";

import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearDownloads,
  listDownloads,
  retryDownload,
  trackDownload,
} from "./download-list";
import {
  applyDownloadBehavior,
  captureDownloadWillBeginGuid,
  downloadForExtension,
  downloadFromPage,
  holdsDownloadEvent,
  retryDownloadFrom,
  routeGuestDownloads,
  saveAsFromPage,
  saveVideoFrameFromPage,
} from "./downloads";
import { type BrowserEntry, createEntry } from "./entry";
import { type GuestRecord } from "./guest-registry";
import {
  notePageOpening,
  notePageSession,
  notePageShown,
} from "./page-sessions";
import {
  agentDownloadsFolder,
  followAgentDownloadsFolders,
} from "./workspace-browser";

// A person's download lands in their Downloads folder, and otherwise
// wherever they say. A temp home stands in for it, laid out as
// `home/Downloads`; a test that wants the folder to refuse the file points
// its path at a file instead.
const home = vi.hoisted(() => ({
  dir: "",
  downloads: "",
  workspace: "",
}));
vi.mock("electron", () => ({
  app: {
    getPath: (name: string) => {
      if (name === "downloads") {
        return home.downloads;
      }
      if (name === "home") {
        return home.dir;
      }
      throw new Error(`unexpected path ${name}`);
    },
  },
}));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  getWorkspaceFolder: () => home.workspace,
  // Beside the folders a download lands in, so it refuses none of them.
  getUserDataDir: () => `${home.dir}/user-data`,
  workspaceWorkFoldersDir: () => `${home.dir}/work/workspace`,
}));
// The downloads folders the workspace names for the tabs agents drive, as
// a test says them.
const named = vi.hoisted(() => {
  let say: (folders: [string, string][]) => void = () => undefined;
  return {
    async *folders() {
      for (;;) {
        yield await new Promise<{ entries: [string, string][]; whole: true }>(
          (resolve) => {
            say = (entries) => {
              resolve({ entries, whole: true });
            };
          },
        );
      }
    },
    say: (folders: [string, string][]) => {
      say(folders);
    },
  };
});
vi.mock(import("../lib/workspace-host-client"), async (importOriginal) => ({
  ...(await importOriginal()),
  // Only the downloads folders are read of the host here, so the cast
  // spares the test a whole client.
  whenHostReady: () =>
    Promise.resolve({
      client: {
        internal: {
          browser: {
            live: {
              agentDownloadsFolders: () => Promise.resolve(named.folders()),
            },
          },
        },
      },
      run: 1,
    } as never),
}));
// The download mark is written by a test that asks for it; the rest write
// none, so no `xattr` runs against a fake download's path.
vi.mock("@/electron-main/lib/download-mark", () => ({
  markFromInternet: () => Promise.resolve(),
}));
// The download list's saved copy, in memory.
const saved = vi.hoisted(() => ({ downloads: [] as unknown[] }));
vi.mock("@/electron-main/stores/workspace/downloads", () => ({
  getDownloadsStore: () => ({
    get: () => saved.downloads,
    set: (_key: string, value: unknown[]) => {
      saved.downloads = value;
    },
  }),
}));

const TARGET_ID = browserTargetOf(StoreId.newTabId());
/** The session of a chat a page is opened for. */
const SESSION = {
  chatId: ChatIdSchema.parse("2026-12-01-read-the-menu"),
  sessionId: StoreId.newSessionId(),
};

beforeEach(() => {
  home.dir = fs.mkdtempSync(path.join(os.tmpdir(), "downloads-test-"));
  home.downloads = path.join(home.dir, "Downloads");
  home.workspace = path.join(home.dir, "workspace");
});

afterEach(() => {
  clearDownloads();
  fs.rmSync(home.dir, { force: true, recursive: true });
  vi.restoreAllMocks();
});

interface FakeItem extends EventEmitter {
  canResume: () => boolean;
  cancel: ReturnType<typeof vi.fn>;
  /** The server's Content-Disposition, empty for one that names no file. */
  contentDisposition: string;
  getContentDisposition: () => string;
  getFilename: () => string;
  getReceivedBytes: () => number;
  getSavePath: () => string;
  getTotalBytes: () => number;
  getURL: () => string;
  getURLChain: () => string[];
  isPaused: () => boolean;
  /** Where the transfer is writing, which the person's own pick also sets. */
  savePath: string;
  setSaveDialogOptions: ReturnType<typeof vi.fn>;
  setSavePath: ReturnType<typeof vi.fn>;
}

interface Deferred {
  reject: (error: Error) => void;
  resolve: () => void;
}

// A path no folder can be made at: its parent is a file.
function unwritableDir() {
  const blocker = path.join(home.dir, "blocker");
  fs.writeFileSync(blocker, "");
  return path.join(blocker, "downloads");
}

let webContentsCounter = 0;

// An entry with its guest bound, the state every entry is in once a download
// can reach it. Only the id matters: the handler attributes a download to a
// guest by it.
function makeEntry(targetId: BrowserTargetId = TARGET_ID): BrowserEntry {
  const entry = createEntry({
    partitionDir: "/tmp/partition" as AbsolutePath,
    targetId,
  });
  entry.webContents = { id: ++webContentsCounter } as WebContents;
  return entry;
}

function makeFakeItem({
  filename = "report.pdf",
  sentTo,
  url = "https://example.com/report.pdf",
}: { filename?: string; sentTo?: string; url?: string } = {}): FakeItem {
  const emitter = new EventEmitter();
  const item: FakeItem = Object.assign(emitter, {
    canResume: () => false,
    cancel: vi.fn(),
    contentDisposition: "",
    getContentDisposition: () => item.contentDisposition,
    getFilename: () => filename,
    getReceivedBytes: () => 1024,
    getSavePath: () => item.savePath,
    getTotalBytes: () => 1024,
    getURL: () => url,
    getURLChain: () => (sentTo === undefined ? [url] : [sentTo, url]),
    isPaused: () => false,
    on: emitter.on.bind(emitter),
    savePath: "",
    setSaveDialogOptions: vi.fn(),
    setSavePath: vi.fn((to: string) => {
      item.savePath = to;
    }),
  });
  return item;
}

describe("applyDownloadBehavior", () => {
  it.each([
    { behavior: "allow" as const, expected: "/tmp/dl" },
    { behavior: "allowAndName" as const, expected: "/tmp/dl" },
  ])(
    "authorizes when behavior=$behavior with downloadPath",
    ({ behavior, expected }) => {
      const entry = makeEntry();
      applyDownloadBehavior(entry, { behavior, downloadPath: "/tmp/dl" });
      expect(entry.authorizedDownloadPath).toBe(expected);
    },
  );

  it.each([
    { fileName: "report.csv", taken: "report.csv" },
    { fileName: "../report.csv", taken: null },
    { fileName: "out/report.csv", taken: null },
    { fileName: "..", taken: null },
  ])("takes the file's name $fileName only bare", ({ fileName, taken }) => {
    const entry = makeEntry();
    applyDownloadBehavior(entry, {
      behavior: "allow",
      downloadPath: "/tmp/dl",
      fileName,
    });
    expect([
      entry.authorizedDownloadPath,
      entry.authorizedDownloadName,
    ]).toEqual(taken === null ? [null, null] : ["/tmp/dl", taken]);
  });

  it.each([{ behavior: "deny" as const }, { behavior: "default" as const }])(
    "clears authorization when behavior=$behavior",
    ({ behavior }) => {
      const entry = makeEntry();
      entry.authorizedDownloadPath = "/tmp/dl";
      applyDownloadBehavior(entry, { behavior, downloadPath: "/tmp/dl" });
      expect(entry.authorizedDownloadPath).toBeNull();
    },
  );
});

describe("captureDownloadWillBeginGuid", () => {
  it("records guid keyed by url", () => {
    const entry = makeEntry();
    captureDownloadWillBeginGuid(entry, {
      frameId: "f",
      guid: "g-1",
      suggestedFilename: "x.pdf",
      url: "https://example.com/x.pdf",
    });
    expect(entry.pendingDownloadGuids.get("https://example.com/x.pdf")).toBe(
      "g-1",
    );
  });
});
// What the guest registry answers for the downloads: the entry bound to a
// guest, found by its contents id, and the document a guest loaded, as the
// fake guest's main frame names it.
function lookupIn(
  entries: Map<BrowserTargetId, BrowserEntry>,
  records: GuestRecord[] = [],
) {
  const entryOf = (id: number | undefined) =>
    [...entries.values()].find((entry) => entry.webContents?.id === id);
  return {
    documentOf: (id: number | undefined) =>
      entryOf(id)?.webContents?.mainFrame.url,
    entryOf,
    get: (id: number) => records.find((record) => record.id === id),
    records: () => records.values(),
  };
}

// The registry's record of an entry's guest, as a page that has or has not
// committed a document leaves it.
function recordOf(
  entry: BrowserEntry,
  { committed, userInputAt = 0 }: { committed: boolean; userInputAt?: number },
): GuestRecord {
  const contents = entry.webContents;
  if (!contents) {
    throw new Error("entry has no guest bound");
  }
  return {
    committed,
    contents,
    documentStartedAt: 0,
    edited: false,
    editedAt: 0,
    entry,
    frames: new Map(),
    htmlFullScreen: false,
    id: contents.id,
    pictureInPicture: false,
    role: "webview",
    soundChangedAt: 0,
    userInputAt,
    usedByPerson: false,
    wasScrolled: false,
  };
}

// Every listener runs on every event, as on a real Session.
function makeSession() {
  type Listener = (
    event: unknown,
    item: FakeItem,
    webContents: WebContents | null,
  ) => void;
  const listeners: Record<string, Listener[]> = {};
  const session = {
    downloadURL: vi.fn(),
    on(eventName: string, cb: Listener) {
      (listeners[eventName] ??= []).push(cb);
      return session;
    },
  } as unknown as Session;
  function trigger(item: FakeItem, from: BrowserEntry) {
    const callbacks = listeners["will-download"];
    if (!callbacks?.length) {
      throw new Error("will-download not registered");
    }
    if (!from.webContents) {
      throw new Error("entry has no guest bound");
    }
    for (const cb of callbacks) {
      cb({}, item, from.webContents);
    }
  }
  // Electron names no guest when the page that started it is gone.
  function triggerWithoutPage(item: FakeItem) {
    for (const cb of listeners["will-download"] ?? []) {
      cb({}, item, null);
    }
  }
  return { session, trigger, triggerWithoutPage };
}

describe("routeGuestDownloads", () => {
  describe("a download the person asked for again", () => {
    it("lands in their Downloads folder though no page's guest asked for it", async () => {
      const stray = makeEntry();
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(new Map()));

      expect(
        await retryDownloadFrom(session, {
          filename: "report.pdf",
          id: "stopped",
          path: path.join(home.downloads, "report.pdf"),
          url: "https://example.com/report.pdf",
        }),
      ).toBe(true);
      const item = makeFakeItem();
      trigger(item, stray);

      expect(item.cancel).not.toHaveBeenCalled();
      expect(item.setSavePath).toHaveBeenCalledWith(
        path.join(home.downloads, "report.pdf"),
      );
    });

    it.each([
      ["in it, under the name they gave it", true],
      ["wherever they say, once it is gone", false],
    ])("saved in a folder they chose goes %s", async (_where, isThere) => {
      const chosen = path.join(home.dir, "Taxes");
      if (isThere) {
        fs.mkdirSync(chosen);
      }
      const { session, triggerWithoutPage } = makeSession();
      routeGuestDownloads(session, lookupIn(new Map()));

      await retryDownloadFrom(session, {
        filename: "2025.pdf",
        id: "stopped",
        path: path.join(chosen, "2025.pdf"),
        url: "https://example.com/report.pdf",
      });
      const item = makeFakeItem();
      triggerWithoutPage(item);

      expect(item.savePath).toBe(isThere ? path.join(chosen, "2025.pdf") : "");
      expect(item.setSaveDialogOptions.mock.calls).toEqual(
        isThere ? [] : [[{ defaultPath: "2025.pdf" }]],
      );
      expect(fs.existsSync(chosen)).toBe(isThere);
    });

    it.each([
      ["the question where to save is canceled", "cancelled"],
      ["its request fails before they answer", "interrupted"],
    ])("stays on the list to try again when %s", async (_what, state) => {
      const gone = path.join(home.dir, "Disk", "2025.pdf");
      const { session, triggerWithoutPage } = makeSession();
      routeGuestDownloads(session, lookupIn(new Map()));
      const stopped = makeFakeItem();
      trackDownload(stopped as unknown as DownloadItem, gone, {
        filename: "2025.pdf",
      });
      stopped.emit("done", {}, "cancelled");
      const row = listDownloads()[0];
      const rowNow = () => listDownloads().find(({ id }) => id === row?.id);
      const tryAgain = () =>
        retryDownload(row?.id ?? "", (download, from) =>
          retryDownloadFrom(session, download, from),
        );

      await tryAgain();
      const item = makeFakeItem();
      triggerWithoutPage(item);
      // The question is up, and one is enough.
      await tryAgain();
      expect(session.downloadURL).toHaveBeenCalledTimes(1);
      expect(rowNow()).toEqual(row);
      item.emit("done", {}, state);
      expect(rowNow()).toEqual(row);

      fs.mkdirSync(path.dirname(gone));
      await tryAgain();
      triggerWithoutPage(makeFakeItem());
      expect(rowNow()).toBeUndefined();
      expect(listDownloads()[0]).toMatchObject({
        path: gone,
        state: "progressing",
      });
    });

    it("saved by an extension under a name of its own keeps that name", async () => {
      const { session, triggerWithoutPage } = makeSession();
      routeGuestDownloads(session, lookupIn(new Map()));
      const url = "https://example.com/report.pdf";
      downloadForExtension(
        session,
        url,
        {},
        {
          conflictAction: "uniquify",
          extensionId: "invoices",
          filename: "Invoices/2025-01.pdf",
          saveAs: false,
          started: () => undefined,
        },
      );
      const stopped = makeFakeItem();
      triggerWithoutPage(stopped);
      stopped.emit("done", {}, "cancelled");

      await retryDownload(listDownloads()[0]?.id ?? "", (download, from) =>
        retryDownloadFrom(session, download, from),
      );
      const item = makeFakeItem();
      triggerWithoutPage(item);

      expect(item.savePath).toBe(
        path.join(home.downloads, "Invoices", "2025-01.pdf"),
      );
    });

    it("an agent saved in its own folder lands in their Downloads folder", async () => {
      const work = path.join(home.dir, "work");
      fs.mkdirSync(work);
      const { session, triggerWithoutPage } = makeSession();
      routeGuestDownloads(session, lookupIn(new Map()));

      await retryDownloadFrom(session, {
        agent: true,
        filename: "report.pdf",
        id: "stopped",
        path: path.join(work, "report.pdf"),
        url: "https://example.com/report.pdf",
      });
      const item = makeFakeItem();
      triggerWithoutPage(item);

      expect(item.savePath).toBe(path.join(home.downloads, "report.pdf"));
    });

    it("lands in their Downloads folder when no page started it", () => {
      const { session, triggerWithoutPage } = makeSession();
      routeGuestDownloads(session, lookupIn(new Map()));

      const item = makeFakeItem();
      triggerWithoutPage(item);

      expect(item.cancel).not.toHaveBeenCalled();
      expect(item.setSavePath).toHaveBeenCalledWith(
        path.join(home.downloads, "report.pdf"),
      );
    });

    it.each(["file:///Users/someone/report.pdf", "blob:https://example.com/1"])(
      "is not asked of %s, which only its page downloads",
      async (url) => {
        const { session } = makeSession();
        expect(
          await retryDownloadFrom(session, {
            filename: "report.pdf",
            id: "stopped",
            path: null,
            url,
          }),
        ).toBe(false);
      },
    );
  });

  describe("a download the person started", () => {
    it("lands in their Downloads folder under its own name", () => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries));

      const item = makeFakeItem();
      trigger(item, entry);

      expect(item.cancel).not.toHaveBeenCalled();
      expect(item.setSavePath).toHaveBeenCalledWith(
        path.join(home.downloads, "report.pdf"),
      );
    });

    it("marks it downloaded once it completes, and only then", async () => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      const marked: string[] = [];
      const failing: string[] = [];
      routeGuestDownloads(session, lookupIn(entries), {
        markDownloaded: (file) => {
          marked.push(file);
          return file.endsWith("broken.html")
            ? Promise.reject(new Error("no xattr")).finally(() =>
                failing.push(file),
              )
            : Promise.resolve();
        },
      });

      const items = ["page.html", "gone.html", "broken.html"].map((filename) =>
        makeFakeItem({ filename, url: `https://example.com/${filename}` }),
      );
      for (const item of items) {
        trigger(item, entry);
      }
      const [page, gone, broken] = items;
      page?.emit("done", {}, "completed");
      gone?.emit("done", {}, "cancelled");
      broken?.emit("done", {}, "completed");
      await vi.waitFor(() => expect(failing).toHaveLength(1));

      expect(marked).toEqual([
        path.join(home.downloads, "page.html"),
        path.join(home.downloads, "broken.html"),
      ]);
    });

    it("leaves nothing behind from proving the folder writable", () => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries));

      trigger(makeFakeItem(), entry);

      expect(fs.readdirSync(home.downloads)).toEqual([]);
    });

    it("gives two downloads of one name running together a name each", () => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries));

      const first = makeFakeItem();
      const second = makeFakeItem();
      trigger(first, entry);
      trigger(second, entry);
      expect([first.savePath, second.savePath]).toEqual([
        path.join(home.downloads, "report.pdf"),
        path.join(home.downloads, "report-2.pdf"),
      ]);

      // Ended with nothing written, the name is free again.
      first.emit("done", {}, "cancelled");
      const third = makeFakeItem();
      trigger(third, entry);
      expect(third.savePath).toBe(path.join(home.downloads, "report.pdf"));
    });

    it("takes a numbered name when the folder already holds one", () => {
      fs.mkdirSync(home.downloads, { recursive: true });
      fs.writeFileSync(path.join(home.downloads, "report.pdf"), "");
      fs.writeFileSync(path.join(home.downloads, "report-2.pdf"), "");
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries));

      const item = makeFakeItem();
      trigger(item, entry);

      expect(item.setSavePath).toHaveBeenCalledWith(
        path.join(home.downloads, "report-3.pdf"),
      );
    });

    it("asks where to put it when Downloads takes no file", () => {
      home.downloads = unwritableDir();
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries));

      const item = makeFakeItem();
      trigger(item, entry);

      // No save path and no cancel is what puts the system's question up.
      expect(item.cancel).not.toHaveBeenCalled();
      expect(item.setSavePath).not.toHaveBeenCalled();
      expect(item.setSaveDialogOptions).toHaveBeenCalledWith({
        defaultPath: "report.pdf",
      });
    });

    it("lists the place the person picked once the file is there", () => {
      home.downloads = unwritableDir();
      const picked = path.join(home.dir, "Desktop", "report.pdf");
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries));

      const item = makeFakeItem();
      trigger(item, entry);
      item.savePath = picked;
      item.emit("done", {}, "completed");

      expect(listDownloads()[0]).toMatchObject({
        path: picked,
        state: "completed",
      });
    });

    it.each([
      { listed: "completed" as const, state: "completed" as const },
      { listed: "failed" as const, state: "interrupted" as const },
      { listed: "canceled" as const, state: "cancelled" as const },
    ])(
      "lists where it ended up when it finishes $state",
      ({ listed, state }) => {
        const entries = new Map<BrowserTargetId, BrowserEntry>();
        const entry = makeEntry();
        entries.set(TARGET_ID, entry);
        const { session, trigger } = makeSession();
        routeGuestDownloads(session, lookupIn(entries));

        const item = makeFakeItem();
        trigger(item, entry);
        (item as unknown as EventEmitter).emit("done", {}, state);

        expect(listDownloads()[0]).toMatchObject({
          filename: "report.pdf",
          path: path.join(home.downloads, "report.pdf"),
          receivedBytes: 1024,
          state: listed,
          totalBytes: 1024,
          url: "https://example.com/report.pdf",
        });
      },
    );

    it("goes through no agent-browser event", () => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      const onEvent = vi.fn();
      entry.eventListeners.add(onEvent);
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries));

      const item = makeFakeItem();
      trigger(item, entry);
      (item as unknown as EventEmitter).emit("done", {}, "completed");

      expect(onEvent).not.toHaveBeenCalled();
    });
  });

  describe("an image the person picked Save Image As… for", () => {
    it("asks where it goes and lists it once placed, even with the agent's folder set", () => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      entry.authorizedDownloadPath = "/tmp/dl";
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries));
      const url = "https://example.com/cat.jpg";
      const guest = { downloadURL: vi.fn(), id: ++webContentsCounter };
      entry.webContents = guest as unknown as WebContents;

      saveAsFromPage(entry.webContents, url);
      const item = makeFakeItem({ filename: "cat.jpg", url });
      trigger(item, entry);

      expect(guest.downloadURL).toHaveBeenCalledWith(url, { headers: {} });
      expect(item.setSavePath).not.toHaveBeenCalled();
      expect(item.setSaveDialogOptions).toHaveBeenCalledWith({
        defaultPath: "cat.jpg",
      });
      expect(entry.authorizedDownloadPath).toBe("/tmp/dl");
      // Nothing is listed while the system's question is up.
      expect(
        listDownloads().map((download) => download.filename),
      ).not.toContain("cat.jpg");

      const picked = path.join(home.dir, "Desktop", "cat.jpg");
      item.savePath = picked;
      item.emit("updated", {}, "progressing");
      expect(listDownloads()[0]).toMatchObject({
        filename: "cat.jpg",
        path: picked,
        state: "progressing",
      });
    });

    it("lists nothing when the person cancels the question", () => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries));
      const url = "https://example.com/clip.mp4";
      const guest = { downloadURL: vi.fn(), id: ++webContentsCounter };
      entry.webContents = guest as unknown as WebContents;

      saveAsFromPage(entry.webContents, url);
      const item = makeFakeItem({ filename: "clip.mp4", url });
      trigger(item, entry);
      item.emit("done", {}, "cancelled");

      expect(
        listDownloads().map((download) => download.filename),
      ).not.toContain("clip.mp4");
    });

    it("asks through the held dialog in a driven run, then saves where it answered", async () => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      const picked = path.join(home.dir, "Desktop", "cat.jpg");
      const askHeld = vi.fn(() => Promise.resolve(picked));
      routeGuestDownloads(session, lookupIn(entries), { askHeld });
      const url = "https://example.com/cat.jpg";
      const guest = {
        downloadURL: vi.fn(),
        id: ++webContentsCounter,
        isDestroyed: () => false,
      };
      entry.webContents = guest as unknown as WebContents;

      saveAsFromPage(entry.webContents, url);
      const first = makeFakeItem({ filename: "cat.jpg", url });
      trigger(first, entry);

      expect(askHeld).toHaveBeenCalledWith("cat.jpg");
      expect(first.cancel).toHaveBeenCalled();
      expect(first.setSaveDialogOptions).not.toHaveBeenCalled();
      await vi.waitFor(() => {
        expect(guest.downloadURL).toHaveBeenCalledTimes(2);
      });
      const again = makeFakeItem({ filename: "cat.jpg", url });
      trigger(again, entry);
      expect(again.setSavePath).toHaveBeenCalledWith(picked);
      expect(listDownloads()[0]).toMatchObject({
        filename: "cat.jpg",
        path: picked,
        state: "progressing",
      });
    });

    it("asks only once, so the next download of it lands as usual", () => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries));
      const url = "https://example.com/cat.jpg";
      const guest = { downloadURL: vi.fn(), id: ++webContentsCounter };
      entry.webContents = guest as unknown as WebContents;

      saveAsFromPage(entry.webContents, url);
      trigger(makeFakeItem({ filename: "cat.jpg", url }), entry);
      const again = makeFakeItem({ filename: "cat.jpg", url });
      trigger(again, entry);

      expect(again.setSavePath).toHaveBeenCalledWith(
        path.join(home.downloads, "cat.jpg"),
      );
    });
  });

  describe("a video frame the person picked Save Video Frame As… for", () => {
    it("asks where the page's download of the frame goes, once", () => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries));
      const guest = { id: ++webContentsCounter, saveVideoFrameAs: vi.fn() };
      entry.webContents = guest as unknown as WebContents;

      saveVideoFrameFromPage(entry.webContents, 10, 20);
      const frame = makeFakeItem({
        filename: "frame.png",
        url: "blob:https://example.com/7c1e",
      });
      trigger(frame, entry);
      const later = makeFakeItem({
        filename: "clip.png",
        url: "blob:https://example.com/91aa",
      });
      trigger(later, entry);

      expect(guest.saveVideoFrameAs).toHaveBeenCalledWith(10, 20);
      expect(frame.setSaveDialogOptions).toHaveBeenCalledWith({
        defaultPath: "frame.png",
      });
      expect(frame.setSavePath).not.toHaveBeenCalled();
      expect(later.setSavePath).toHaveBeenCalledWith(
        path.join(home.downloads, "clip.png"),
      );
    });
  });

  describe("a link the person picked Download Linked File for", () => {
    it("lands in their Downloads folder, even with the agent's folder set", () => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      entry.authorizedDownloadPath = "/tmp/dl";
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries));
      const url = "https://example.com/report.pdf";
      const guest = { downloadURL: vi.fn(), id: ++webContentsCounter };
      entry.webContents = guest as unknown as WebContents;

      downloadFromPage(entry.webContents, url);
      const item = makeFakeItem({ url });
      trigger(item, entry);

      expect(item.setSavePath).toHaveBeenCalledWith(
        path.join(home.downloads, "report.pdf"),
      );
      expect(entry.authorizedDownloadPath).toBe("/tmp/dl");
    });

    it("sends the menu's headers and saves under the link's own name", () => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries));
      const url = "https://example.com/download?id=8812";
      const guest = { downloadURL: vi.fn(), id: ++webContentsCounter };
      entry.webContents = guest as unknown as WebContents;
      const headers = { Referer: "https://example.com/invoices" };

      downloadFromPage(entry.webContents, url, {
        headers,
        suggestedFilename: "../March: invoice.pdf",
      });
      const item = makeFakeItem({ filename: "download", url });
      trigger(item, entry);

      expect(guest.downloadURL).toHaveBeenCalledWith(url, { headers });
      expect(item.setSavePath).toHaveBeenCalledWith(
        path.join(home.downloads, "March_ invoice.pdf"),
      );
      expect(listDownloads()[0]?.filename).toBe("March_ invoice.pdf");
    });

    it("keeps the name the server gives over the link's", () => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries));
      const url = "https://example.com/download?id=8812";
      const guest = { downloadURL: vi.fn(), id: ++webContentsCounter };
      entry.webContents = guest as unknown as WebContents;

      downloadFromPage(entry.webContents, url, {
        headers: {},
        suggestedFilename: "invoice.pdf",
      });
      const item = makeFakeItem({ filename: "INV-8812.pdf", url });
      item.contentDisposition = 'attachment; filename="INV-8812.pdf"';
      trigger(item, entry);

      expect(item.setSavePath).toHaveBeenCalledWith(
        path.join(home.downloads, "INV-8812.pdf"),
      );
    });
  });

  // A popup that stays a window of its own has no tab's entry, so any other
  // download from it is canceled.
  describe("a download a popup window's menu asked for", () => {
    it("asks through the held dialog in a driven run, then saves where it answered", async () => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const popup = makeEntry(browserTargetOf(StoreId.newTabId()));
      const { session, trigger } = makeSession();
      const picked = path.join(home.dir, "Desktop", "report.pdf");
      const askHeld = vi.fn(() => Promise.resolve(picked));
      routeGuestDownloads(session, lookupIn(entries), { askHeld });
      const url = "https://example.com/report.pdf";
      const guest = {
        downloadURL: vi.fn(),
        id: ++webContentsCounter,
        isDestroyed: () => false,
      };
      popup.webContents = guest as unknown as WebContents;

      saveAsFromPage(popup.webContents, url);
      const first = makeFakeItem({ url });
      trigger(first, popup);

      expect(askHeld).toHaveBeenCalledWith("report.pdf");
      expect(first.setSaveDialogOptions).not.toHaveBeenCalled();
      await vi.waitFor(() => {
        expect(guest.downloadURL).toHaveBeenCalledTimes(2);
      });
      const again = makeFakeItem({ url });
      trigger(again, popup);
      expect(again.cancel).not.toHaveBeenCalled();
      expect(again.setSavePath).toHaveBeenCalledWith(picked);
    });

    it.each([
      ["Save Image As…", saveAsFromPage, "asks"],
      ["Download Linked File As…", saveAsFromPage, "asks"],
      ["Download Linked File", downloadFromPage, "saves"],
    ] as const)(
      "is the person's from %s, and %s where it goes",
      (_row, ask, does) => {
        const entries = new Map<BrowserTargetId, BrowserEntry>();
        const popup = makeEntry(browserTargetOf(StoreId.newTabId()));
        const { session, trigger } = makeSession();
        routeGuestDownloads(session, lookupIn(entries));
        const url = "https://example.com/report.pdf";
        const guest = { downloadURL: vi.fn(), id: ++webContentsCounter };
        popup.webContents = guest as unknown as WebContents;

        ask(popup.webContents, url);
        const item = makeFakeItem({ url });
        trigger(item, popup);

        expect(item.cancel).not.toHaveBeenCalled();
        if (does === "asks") {
          expect(item.setSavePath).not.toHaveBeenCalled();
          expect(item.setSaveDialogOptions).toHaveBeenCalledWith({
            defaultPath: "report.pdf",
          });
        } else {
          expect(item.setSavePath).toHaveBeenCalledWith(
            path.join(home.downloads, "report.pdf"),
          );
        }
      },
    );
  });

  it("routes a download by the guest that started it when several share the session", () => {
    const entries = new Map<BrowserTargetId, BrowserEntry>();
    const authorized = makeEntry();
    authorized.authorizedDownloadPath = "/tmp/dl";
    const authorizedEvents = vi.fn();
    authorized.eventListeners.add(authorizedEvents);
    entries.set(TARGET_ID, authorized);

    const otherTargetId = browserTargetOf(StoreId.newTabId());
    const other = makeEntry(otherTargetId);
    const otherEvents = vi.fn();
    other.eventListeners.add(otherEvents);
    entries.set(otherTargetId, other);

    const { session, trigger } = makeSession();
    routeGuestDownloads(session, lookupIn(entries));

    const fromAuthorized = makeFakeItem();
    trigger(fromAuthorized, authorized);
    expect(fromAuthorized.cancel).not.toHaveBeenCalled();
    expect(fromAuthorized.setSavePath).toHaveBeenCalledOnce();
    expect(authorizedEvents).toHaveBeenCalledWith(
      "Page.downloadWillBegin",
      expect.objectContaining({ frameId: TARGET_ID }),
    );
    expect(otherEvents).not.toHaveBeenCalled();

    // The other guest holds no authorization, so its download is the
    // person's: saved under its own name, and never reported to the agent's
    // listeners on either guest.
    const fromOther = makeFakeItem();
    trigger(fromOther, other);
    expect(fromOther.cancel).not.toHaveBeenCalled();
    expect(fromOther.setSavePath).toHaveBeenCalledWith(
      path.join(home.downloads, "report.pdf"),
    );
    expect(authorizedEvents).toHaveBeenCalledOnce();
    expect(otherEvents).not.toHaveBeenCalled();
  });

  it("cancels a download from a guest whose entry is gone", () => {
    const entries = new Map<BrowserTargetId, BrowserEntry>();
    const live = makeEntry();
    live.authorizedDownloadPath = "/tmp/dl";
    entries.set(TARGET_ID, live);
    const gone = makeEntry(browserTargetOf(StoreId.newTabId()));

    const { session, trigger } = makeSession();
    routeGuestDownloads(session, lookupIn(entries));

    const item = makeFakeItem();
    trigger(item, gone);

    expect(item.cancel).toHaveBeenCalledOnce();
    expect(item.setSavePath).not.toHaveBeenCalled();
  });

  it("uses captured guid for save path and synthesizes Page.downloadWillBegin", () => {
    const entries = new Map<BrowserTargetId, BrowserEntry>();
    const entry = makeEntry();
    entry.authorizedDownloadPath = "/tmp/dl";
    entry.pendingDownloadGuids.set(
      "https://example.com/report.pdf",
      "guid-from-cdp",
    );
    const onEvent = vi.fn();
    entry.eventListeners.add(onEvent);
    entries.set(TARGET_ID, entry);

    const { session, trigger } = makeSession();
    routeGuestDownloads(session, lookupIn(entries));

    const item = makeFakeItem();
    trigger(item, entry);

    expect(item.setSavePath).toHaveBeenCalledWith("/tmp/dl/guid-from-cdp");
    expect(entry.pendingDownloadGuids.size).toBe(0);
    expect(onEvent).toHaveBeenCalledWith("Page.downloadWillBegin", {
      frameId: TARGET_ID,
      guid: "guid-from-cdp",
      suggestedFilename: "report.pdf",
      url: "https://example.com/report.pdf",
    });
  });

  describe("a local file the page may not save", () => {
    const pageAt = (entry: BrowserEntry, url: string) => {
      entry.webContents = {
        id: ++webContentsCounter,
        mainFrame: { url },
      } as unknown as WebContents;
    };

    it("tells agent-browser at once that the download was canceled", () => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      pageAt(entry, "file:///Users/me/site/index.html");
      entry.authorizedDownloadPath = "/tmp/dl";
      entry.pendingDownloadGuids.set("file:///etc/hosts", "guid-1");
      const onEvent = vi.fn();
      entry.eventListeners.add(onEvent);
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries));

      const item = makeFakeItem({
        filename: "hosts",
        url: "file:///etc/hosts",
      });
      trigger(item, entry);

      expect(item.cancel).toHaveBeenCalledOnce();
      expect(item.setSavePath).not.toHaveBeenCalled();
      expect(entry.authorizedDownloadPath).toBeNull();
      expect(onEvent.mock.calls).toEqual([
        [
          "Page.downloadWillBegin",
          {
            frameId: TARGET_ID,
            guid: "guid-1",
            suggestedFilename: "hosts",
            url: "file:///etc/hosts",
          },
        ],
        [
          "Page.downloadProgress",
          {
            guid: "guid-1",
            receivedBytes: 0,
            state: "canceled",
            totalBytes: 0,
          },
        ],
      ]);
    });

    it("cancels the person's own click without an agent-browser event", () => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      pageAt(entry, "file:///Users/me/site/index.html");
      const onEvent = vi.fn();
      entry.eventListeners.add(onEvent);
      entries.set(TARGET_ID, entry);
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries));

      const item = makeFakeItem({
        filename: "hosts",
        url: "file:///etc/hosts",
      });
      trigger(item, entry);

      expect(item.cancel).toHaveBeenCalledOnce();
      expect(onEvent).not.toHaveBeenCalled();
    });
  });

  it("falls back to a generated UUID when no guid was captured", () => {
    const entries = new Map<BrowserTargetId, BrowserEntry>();
    const entry = makeEntry();
    entry.authorizedDownloadPath = "/tmp/dl";
    entries.set(TARGET_ID, entry);

    const { session, trigger } = makeSession();
    routeGuestDownloads(session, lookupIn(entries));

    vi.spyOn(crypto, "randomUUID").mockReturnValue(
      "00000000-0000-0000-0000-000000000001",
    );

    const item = makeFakeItem();
    trigger(item, entry);

    expect(item.setSavePath).toHaveBeenCalledWith(
      "/tmp/dl/00000000-0000-0000-0000-000000000001",
    );
  });

  it.each([
    { expectedState: "completed" as const, state: "completed" as const },
    { expectedState: "canceled" as const, state: "interrupted" as const },
    { expectedState: "canceled" as const, state: "cancelled" as const },
  ])(
    "emits Page.downloadProgress with state=$expectedState when item finishes with $state",
    async ({ expectedState, state }) => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      entry.authorizedDownloadPath = "/tmp/dl";
      entry.pendingDownloadGuids.set("https://example.com/report.pdf", "g");
      const onEvent = vi.fn();
      entry.eventListeners.add(onEvent);
      entries.set(TARGET_ID, entry);

      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries));

      const item = makeFakeItem();
      trigger(item, entry);

      onEvent.mockClear();
      (item as unknown as EventEmitter).emit("done", {}, state);

      await vi.waitFor(() =>
        expect(onEvent).toHaveBeenCalledWith("Page.downloadProgress", {
          guid: "g",
          receivedBytes: 1024,
          state: expectedState,
          totalBytes: 1024,
        }),
      );
    },
  );

  // agent-browser moves the file off its GUID name as soon as it reads
  // completed, so a mark written after that finds no file.
  it.each([
    { mark: "written", settle: (d: Deferred) => d.resolve() },
    {
      mark: "refused",
      settle: (d: Deferred) => d.reject(new Error("no xattr")),
    },
  ])(
    "tells the agent its download completed only once the mark is $mark",
    async ({ settle }) => {
      const entries = new Map<BrowserTargetId, BrowserEntry>();
      const entry = makeEntry();
      entry.authorizedDownloadPath = "/tmp/dl";
      entry.pendingDownloadGuids.set("https://example.com/report.pdf", "g");
      const heard: string[] = [];
      entry.eventListeners.add((method) => heard.push(method));
      entries.set(TARGET_ID, entry);
      const marking: { deferred?: Deferred; file?: string } = {};
      const { session, trigger } = makeSession();
      routeGuestDownloads(session, lookupIn(entries), {
        markDownloaded: (file) => {
          marking.file = file;
          return new Promise((resolve, reject) => {
            marking.deferred = { reject, resolve };
          });
        },
      });

      const item = makeFakeItem();
      trigger(item, entry);
      // Chromium's own word comes through the guest's debugger, ahead of done.
      const chromiumSays = (state: string) =>
        holdsDownloadEvent(entry, "Page.downloadProgress", {
          guid: "g",
          state,
        });
      expect(chromiumSays("inProgress")).toBe(false);
      expect(chromiumSays("completed")).toBe(true);
      item.emit("done", {}, "completed");
      await Promise.resolve();
      await Promise.resolve();

      expect(marking.file).toBe("/tmp/dl/g");
      expect(heard).toEqual(["Page.downloadWillBegin"]);
      expect(entry.authorizedDownloadPath).toBeNull();
      expect(chromiumSays("completed")).toBe(true);

      if (!marking.deferred) {
        throw new Error("the mark was never asked for");
      }
      settle(marking.deferred);
      await vi.waitFor(() =>
        expect(heard).toEqual([
          "Page.downloadWillBegin",
          "Page.downloadProgress",
        ]),
      );
      expect(chromiumSays("completed")).toBe(false);
    },
  );

  it("lets Chromium's word on the person's own download through", () => {
    const entries = new Map<BrowserTargetId, BrowserEntry>();
    const entry = makeEntry();
    entry.pendingDownloadGuids.set("https://example.com/report.pdf", "g");
    entries.set(TARGET_ID, entry);
    const { session, trigger } = makeSession();
    routeGuestDownloads(session, lookupIn(entries));

    trigger(makeFakeItem(), entry);

    expect(
      holdsDownloadEvent(entry, "Page.downloadProgress", {
        guid: "g",
        state: "completed",
      }),
    ).toBe(false);
  });

  // agent-browser authorizes ahead of each `download` and never rescinds, so
  // the authorization ends with the transfer it was for: the person's next
  // click on the same guest is theirs, not a GUID in the agent's folder.
  it("saves a download the agent named under that name, and lists it as the agent's", () => {
    const entries = new Map<BrowserTargetId, BrowserEntry>();
    const entry = makeEntry();
    const folder = path.join(home.dir, "work", "downloads");
    applyDownloadBehavior(entry, {
      behavior: "allow",
      downloadPath: folder,
      fileName: "q3.csv",
    });
    entries.set(TARGET_ID, entry);
    const { session, trigger } = makeSession();
    routeGuestDownloads(session, lookupIn(entries));

    const item = makeFakeItem();
    trigger(item, entry);
    item.emit("done", {}, "completed");

    expect(item.setSavePath).toHaveBeenCalledWith(path.join(folder, "q3.csv"));
    expect(listDownloads()[0]).toMatchObject({
      agent: true,
      filename: "report.pdf",
      path: path.join(folder, "q3.csv"),
      state: "completed",
    });
    expect([
      entry.authorizedDownloadPath,
      entry.authorizedDownloadName,
    ]).toEqual([null, null]);
  });

  it("spends the agent's authorization on the one download", () => {
    const entries = new Map<BrowserTargetId, BrowserEntry>();
    const entry = makeEntry();
    entry.authorizedDownloadPath = "/tmp/dl";
    entries.set(TARGET_ID, entry);
    const { session, trigger } = makeSession();
    routeGuestDownloads(session, lookupIn(entries));

    const agentItem = makeFakeItem();
    trigger(agentItem, entry);
    (agentItem as unknown as EventEmitter).emit("done", {}, "completed");
    const personItem = makeFakeItem();
    trigger(personItem, entry);

    expect(entry.authorizedDownloadPath).toBeNull();
    expect(personItem.setSavePath).toHaveBeenCalledWith(
      path.join(home.downloads, "report.pdf"),
    );
  });

  it("ignores done event if entry was removed before completion", () => {
    const entries = new Map<BrowserTargetId, BrowserEntry>();
    const entry = makeEntry();
    entry.authorizedDownloadPath = "/tmp/dl";
    const onEvent = vi.fn();
    entry.eventListeners.add(onEvent);
    entries.set(TARGET_ID, entry);

    const { session, trigger } = makeSession();
    routeGuestDownloads(session, lookupIn(entries));

    const item = makeFakeItem();
    trigger(item, entry);
    onEvent.mockClear();

    entries.delete(TARGET_ID);
    (item as unknown as EventEmitter).emit("done", {}, "completed");

    expect(onEvent).not.toHaveBeenCalled();
  });
});

describe("a download right after an agent's command, in the folder the workspace names", () => {
  // Two guests an agent just sent a command, only the first in a tab the
  // workspace names a chat's downloads folder for.
  async function bothClicked() {
    const folder = path.join(
      home.dir,
      "work",
      "workspace",
      "chat",
      "downloads",
    );
    const agentTab = makeEntry();
    const personTab = makeEntry(browserTargetOf(StoreId.newTabId()));
    const entries = new Map<BrowserTargetId, BrowserEntry>();
    for (const entry of [agentTab, personTab]) {
      entry.lastAgentCommandAt = Date.now();
      entries.set(entry.targetId, entry);
    }
    followAgentDownloadsFolders();
    await vi.waitFor(() => {
      named.say([[agentTab.targetId, folder]]);
      expect(agentDownloadsFolder(personTab.targetId)).toBeUndefined();
      expect(agentDownloadsFolder(agentTab.targetId)).toBe(folder);
    });
    const { session, trigger } = makeSession();
    routeGuestDownloads(
      session,
      lookupIn(entries, [
        recordOf(agentTab, { committed: true }),
        recordOf(personTab, { committed: true }),
      ]),
      { noteAgentDownload: () => undefined },
    );
    return { agentTab, folder, personTab, trigger };
  }

  it("lands in the chat's downloads folder in the agent's tab, and in Downloads in another", async () => {
    const { agentTab, folder, personTab, trigger } = await bothClicked();

    const agents = makeFakeItem();
    trigger(agents, agentTab);
    const persons = makeFakeItem();
    trigger(persons, personTab);

    expect(agents.setSavePath).toHaveBeenCalledWith(
      path.join(folder, "report.pdf"),
    );
    expect(persons.setSavePath).toHaveBeenCalledWith(
      path.join(home.downloads, "report.pdf"),
    );
  });

  it("lands in the folder of the session the page was opened for, before the workspace names one", () => {
    const folder = path.join(home.dir, "work", "chat", "downloads");
    const entry = makeEntry(browserTargetOf(StoreId.newTabId()));
    notePageSession(entry.targetId, { by: SESSION, downloadsTo: folder });
    entry.lastAgentCommandAt = Date.now();
    const { session, trigger } = makeSession();
    routeGuestDownloads(
      session,
      lookupIn(new Map([[entry.targetId, entry]]), [
        recordOf(entry, { committed: false }),
      ]),
      { noteAgentDownload: () => undefined },
    );

    const item = makeFakeItem();
    trigger(item, entry);

    expect(item.setSavePath).toHaveBeenCalledWith(
      path.join(folder, "report.pdf"),
    );
  });

  it("is the person's when a link stands where the chat's downloads folder goes", async () => {
    const { agentTab, folder, trigger } = await bothClicked();
    const elsewhere = path.join(home.dir, "elsewhere");
    fs.mkdirSync(elsewhere);
    fs.rmSync(folder, { force: true, recursive: true });
    fs.symlinkSync(elsewhere, folder, "junction");

    const item = makeFakeItem();
    trigger(item, agentTab);

    expect(item.setSavePath).toHaveBeenCalledWith(
      path.join(home.downloads, "report.pdf"),
    );
  });
});

describe("a download an agent's own click started", () => {
  // The guest an agent just pressed in, the chat driving it keeping its
  // downloads in `folder`.
  function agentClicked({
    agentAt = Date.now(),
    personAt = 0,
    showing = "https://example.com/report.pdf",
  }: { agentAt?: number; personAt?: number; showing?: string } = {}) {
    const folder = path.join(home.dir, "work", "chat", "downloads");
    const entries = new Map<BrowserTargetId, BrowserEntry>();
    const entry = makeEntry();
    entry.webContents = {
      getURL: () => showing,
      id: ++webContentsCounter,
      isDestroyed: () => false,
    } as WebContents;
    entry.lastAgentCommandAt = agentAt;
    entries.set(TARGET_ID, entry);
    const noted: unknown[] = [];
    const { session, trigger, triggerWithoutPage } = makeSession();
    routeGuestDownloads(
      session,
      lookupIn(entries, [
        recordOf(entry, { committed: true, userInputAt: personAt }),
      ]),
      {
        agentFolderOf: (targetId) =>
          targetId === TARGET_ID ? folder : undefined,
        noteAgentDownload: (from, _id, download) => {
          noted.push({ from, ...download });
        },
      },
    );
    return { entry, folder, noted, trigger, triggerWithoutPage };
  }

  // Chromium's PDF viewer names no page for the document it downloads.
  it("from the PDF viewer, with no page named, lands in the chat's downloads folder", () => {
    const { folder, triggerWithoutPage } = agentClicked();

    const item = makeFakeItem();
    triggerWithoutPage(item);

    expect(item.cancel).not.toHaveBeenCalled();
    expect(item.setSavePath).toHaveBeenCalledWith(
      path.join(folder, "report.pdf"),
    );
  });

  it("with no page named and no tab showing its address, is the person's", () => {
    const { triggerWithoutPage } = agentClicked({
      showing: "https://example.com/other.pdf",
    });

    const item = makeFakeItem();
    triggerWithoutPage(item);

    expect(item.setSavePath).toHaveBeenCalledWith(
      path.join(home.downloads, "report.pdf"),
    );
  });

  it("lands in the chat's downloads folder under its own name, on the list as the agent's, and is told", () => {
    const { entry, folder, noted, trigger } = agentClicked();

    const item = makeFakeItem();
    trigger(item, entry);
    item.emit("done", {}, "completed");

    const savedAt = path.join(folder, "report.pdf");
    expect(item.setSavePath).toHaveBeenCalledWith(savedAt);
    expect(listDownloads()[0]).toMatchObject({
      agent: true,
      path: savedAt,
      state: "completed",
    });
    expect(noted).toEqual([
      { from: TARGET_ID, path: savedAt, state: "running" },
      { from: TARGET_ID, path: savedAt, state: "completed" },
    ]);
  });

  it("numbers a name already taken the way a browser does", () => {
    const { entry, folder, trigger } = agentClicked();
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "report.pdf"), "");
    fs.writeFileSync(path.join(folder, "report (1).pdf"), "");

    const item = makeFakeItem();
    trigger(item, entry);

    expect(item.setSavePath).toHaveBeenCalledWith(
      path.join(folder, "report (2).pdf"),
    );
  });

  it.each([
    {
      name: "a person's click after the agent's",
      times: { agentAt: Date.now() - 1000, personAt: Date.now() },
    },
    {
      name: "an agent's command long before",
      times: { agentAt: Date.now() - 60_000 },
    },
  ])("leaves $name the person's, in Downloads", ({ times }) => {
    const { entry, noted, trigger } = agentClicked(times);

    const item = makeFakeItem();
    trigger(item, entry);

    expect(item.setSavePath).toHaveBeenCalledWith(
      path.join(home.downloads, "report.pdf"),
    );
    expect(noted).toEqual([]);
  });
});

describe("an agent's authorization a person's click comes after", () => {
  it("leaves the person's download theirs, in Downloads", () => {
    const entries = new Map<BrowserTargetId, BrowserEntry>();
    const entry = makeEntry();
    entries.set(TARGET_ID, entry);
    applyDownloadBehavior(entry, {
      behavior: "allowAndName",
      downloadPath: "/tmp/agent",
    });
    const onEvent = vi.fn();
    entry.eventListeners.add(onEvent);
    const { session, trigger } = makeSession();
    routeGuestDownloads(
      session,
      lookupIn(entries, [
        recordOf(entry, {
          committed: true,
          userInputAt: entry.authorizedDownloadAt + 1,
        }),
      ]),
    );

    const item = makeFakeItem();
    trigger(item, entry);

    expect(item.setSavePath).toHaveBeenCalledWith(
      path.join(home.downloads, "report.pdf"),
    );
    expect(onEvent).not.toHaveBeenCalled();
  });

  it("still claims a download no person's input came before", () => {
    const entries = new Map<BrowserTargetId, BrowserEntry>();
    const entry = makeEntry();
    entries.set(TARGET_ID, entry);
    const record = recordOf(entry, { committed: true, userInputAt: 1 });
    applyDownloadBehavior(entry, {
      behavior: "allowAndName",
      downloadPath: "/tmp/agent",
    });
    const { session, trigger } = makeSession();
    routeGuestDownloads(session, lookupIn(entries, [record]));

    const item = makeFakeItem();
    trigger(item, entry);

    expect(item.savePath.startsWith("/tmp/agent/")).toBe(true);
  });
});

describe("a download that was all a page's first navigation did", () => {
  function setUp({ committed }: { committed: boolean }) {
    const entries = new Map<BrowserTargetId, BrowserEntry>();
    const entry = makeEntry();
    entries.set(TARGET_ID, entry);
    const pageBecameDownload = vi.fn();
    const { session, trigger } = makeSession();
    routeGuestDownloads(
      session,
      lookupIn(entries, [recordOf(entry, { committed })]),
      { pageBecameDownload },
    );
    return { entry, pageBecameDownload, trigger };
  }

  it("says so once the person's file has its place", () => {
    const { entry, pageBecameDownload, trigger } = setUp({ committed: false });

    trigger(makeFakeItem(), entry);

    expect(pageBecameDownload).toHaveBeenCalledExactlyOnceWith(TARGET_ID);
  });

  it("says nothing for a page that committed one first", () => {
    const { entry, pageBecameDownload, trigger } = setUp({ committed: true });

    trigger(makeFakeItem(), entry);

    expect(pageBecameDownload).not.toHaveBeenCalled();
  });

  it("waits for the person to answer where it goes", () => {
    home.downloads = unwritableDir();
    const { entry, pageBecameDownload, trigger } = setUp({ committed: false });

    const item = makeFakeItem();
    trigger(item, entry);
    // The transfer reports progress while the question is still up.
    item.emit("updated", {}, "progressing");
    expect(pageBecameDownload).not.toHaveBeenCalled();
    item.savePath = path.join(home.dir, "Desktop", "report.pdf");
    item.emit("updated", {}, "progressing");
    item.emit("done", {}, "completed");

    expect(pageBecameDownload).toHaveBeenCalledOnce();
  });

  it("leaves the tab to the agent whose download it is", () => {
    const { entry, pageBecameDownload, trigger } = setUp({ committed: false });
    applyDownloadBehavior(entry, {
      behavior: "allowAndName",
      downloadPath: "/tmp/agent",
    });

    trigger(makeFakeItem(), entry);

    expect(pageBecameDownload).not.toHaveBeenCalled();
  });
});

describe("a page an agent asked for at an address", () => {
  const ADDRESS = "https://example.com/latest";

  /** A download starting in a page sent to its address a minute ago. */
  function opened({
    address = ADDRESS,
    authorized,
    becameDownload,
    goBack,
    hasFolder = true,
    isShown = false,
    sentTo = address,
  }: {
    address?: string;
    /** The folder the agent's own `download` command saves to. */
    authorized?: string;
    becameDownload?: (ended: Promise<void>) => void;
    goBack?: () => string | undefined;
    /** Whether the chat has a downloads folder to save to. */
    hasFolder?: boolean;
    isShown?: boolean;
    /** The address that led to the file, where the page's own was another. */
    sentTo?: string;
  } = {}) {
    const folder = path.join(home.dir, "work", "chat", "downloads");
    const entry = makeEntry(browserTargetOf(StoreId.newTabId()));
    entry.lastAgentCommandAt = Date.now() - 60_000;
    if (authorized !== undefined) {
      applyDownloadBehavior(entry, {
        behavior: "allow",
        downloadPath: authorized,
      });
    }
    notePageOpening(entry.targetId, {
      address,
      ...(becameDownload === undefined ? {} : { becameDownload }),
      ...(goBack === undefined ? {} : { goBack }),
    });
    if (isShown) {
      notePageShown(entry.targetId);
    }
    const agentTabBecameDownload = vi.fn();
    const noted: unknown[] = [];
    const { session, trigger } = makeSession();
    routeGuestDownloads(
      session,
      lookupIn(new Map([[entry.targetId, entry]]), [
        recordOf(entry, { committed: isShown }),
      ]),
      {
        agentFolderOf: () => (hasFolder ? folder : undefined),
        agentTabBecameDownload,
        noteAgentDownload: (_from, _id, download) => {
          noted.push(download);
        },
      },
    );

    const item = makeFakeItem({ sentTo });
    trigger(item, entry);
    return {
      agentTabBecameDownload,
      /** Another download the same page starts. */
      downloadAgain: (from?: string) => {
        const next = makeFakeItem({ sentTo: from });
        trigger(next, entry);
        return next;
      },
      item,
      noted,
      savedAt: path.join(folder, "report.pdf"),
      targetId: entry.targetId,
    };
  }

  it("is the agent's download however long its server took, and says so to what opened it, whose page it is to close", async () => {
    const ended = vi.fn();
    const became = vi.fn((settled: Promise<void>) => {
      void settled.then(ended);
    });
    const { agentTabBecameDownload, item, noted, savedAt } = opened({
      becameDownload: became,
    });
    await Promise.resolve();
    expect(became).toHaveBeenCalledOnce();
    expect(ended).not.toHaveBeenCalled();
    item.emit("done", {}, "completed");
    await vi.waitFor(() => {
      expect(ended).toHaveBeenCalled();
    });

    expect(noted).toEqual([
      { opening: ADDRESS, path: savedAt, state: "running" },
      { opening: ADDRESS, path: savedAt, state: "completed" },
    ]);
    expect(agentTabBecameDownload).not.toHaveBeenCalled();
  });

  it("has its tab closed where nothing waits on it, and says so as the file starts", () => {
    const { agentTabBecameDownload, item, noted, savedAt, targetId } = opened();
    item.emit("done", {}, "completed");

    expect(agentTabBecameDownload).toHaveBeenCalledExactlyOnceWith(targetId);
    expect(noted).toEqual([
      { closedTab: true, opening: ADDRESS, path: savedAt, state: "running" },
      { opening: ADDRESS, path: savedAt, state: "completed" },
    ]);
  });

  it("keeps a tab that went back to what it showed before, and says so", () => {
    const { agentTabBecameDownload, noted, savedAt } = opened({
      goBack: () => "tab-1",
    });

    expect(agentTabBecameDownload).not.toHaveBeenCalled();
    expect(noted).toEqual([
      { keptTab: "tab-1", opening: ADDRESS, path: savedAt, state: "running" },
    ]);
  });

  it("downloads as a page like any once its tab went back to what it showed before", () => {
    const goBack = vi.fn(() => "tab-1");
    const { downloadAgain, item, noted } = opened({ goBack });
    item.emit("done", {}, "completed");
    const notedOfFile = noted.length;

    const next = downloadAgain();

    expect(next.savePath).toBe(path.join(home.downloads, "report.pdf"));
    expect(noted).toHaveLength(notedOfFile);
    expect(goBack).toHaveBeenCalledOnce();
  });

  it("is still the agent's download where the page still up in its tab downloads something first", () => {
    const { downloadAgain, item, noted, savedAt } = opened({
      goBack: () => "tab-1",
      sentTo: "https://example.com/export",
    });
    item.emit("done", {}, "completed");

    const file = downloadAgain(ADDRESS);

    expect(file.savePath).toBe(savedAt);
    expect(noted.at(-1)).toEqual({
      keptTab: "tab-1",
      opening: ADDRESS,
      path: savedAt,
      state: "running",
    });
  });

  it("closes a tab that had nothing to go back to", () => {
    const { agentTabBecameDownload, noted } = opened({
      goBack: () => undefined,
    });

    expect(agentTabBecameDownload).toHaveBeenCalledOnce();
    expect(noted).toEqual([expect.objectContaining({ closedTab: true })]);
  });

  it("leaves its tab to the agent whose own download command the file answers", () => {
    const { agentTabBecameDownload, item } = opened({
      authorized: path.join(home.dir, "work", "chat"),
    });
    item.emit("done", {}, "completed");

    expect(agentTabBecameDownload).not.toHaveBeenCalled();
  });

  it("keeps its tab until the person answers where a file with no chat folder goes", () => {
    home.downloads = unwritableDir();
    const { agentTabBecameDownload, item, targetId } = opened({
      hasFolder: false,
    });
    item.emit("updated", {}, "progressing");
    expect(agentTabBecameDownload).not.toHaveBeenCalled();

    item.savePath = path.join(home.dir, "Desktop", "report.pdf");
    item.emit("updated", {}, "progressing");

    expect(agentTabBecameDownload).toHaveBeenCalledExactlyOnceWith(targetId);
  });

  it("is named by the file's address where a page opened it blank and sent it on", () => {
    const { item, noted } = opened({ address: "about:blank" });

    expect(noted).toEqual([
      expect.objectContaining({ opening: item.getURLChain()[0] }),
    ]);
  });

  it("is a page like any once it has shown one, whatever it downloads as it loads", () => {
    const { agentTabBecameDownload, noted } = opened({ isShown: true });

    expect(agentTabBecameDownload).not.toHaveBeenCalled();
    expect(noted).toEqual([]);
  });
});

describe("retryDownloadFrom a page that is still open", () => {
  const zip = {
    filename: "a.zip",
    id: "stopped",
    path: null,
    url: "https://example.com/a.zip",
  };

  it("starts the retry from that page's guest", async () => {
    const entry = makeEntry();
    const downloadURL = vi.fn();
    const record = recordOf(entry, { committed: true });
    const fromPage = {
      ...record,
      contents: Object.assign(record.contents, {
        downloadURL,
        isDestroyed: () => false,
      }),
    };
    const { session } = makeSession();

    await retryDownloadFrom(session, zip, TARGET_ID, {
      records: () => [fromPage].values(),
    });

    expect(downloadURL).toHaveBeenCalledWith("https://example.com/a.zip");
    expect(session.downloadURL).not.toHaveBeenCalled();
  });

  it("starts it from the session once that page is gone", async () => {
    const { session } = makeSession();

    await retryDownloadFrom(session, zip, TARGET_ID, {
      records: () => [].values(),
    });

    expect(session.downloadURL).toHaveBeenCalledWith(
      "https://example.com/a.zip",
    );
  });
});
