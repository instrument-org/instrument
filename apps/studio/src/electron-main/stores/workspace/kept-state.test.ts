import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type WindowTabs } from "@/shared/window/tab-model";
import { appTabCommand } from "@/shared/window/app-tab-ops";
import { closedTabsOf } from "@/shared/window/closed-entry";
import { groupHref } from "@/shared/window/window-href";
import { reopenClosed } from "@/shared/tabs-model";
import { folderHref } from "@/shared/computer-href";
import {
  APP_TABS_KEY,
  KEPT_STATE_CHANNEL,
  SIDEBAR_OPEN_KEY,
  TAB_GROUPS_KEY,
  WINDOW_TABS_KEY,
} from "@/shared/kept-state";
import { TabIdSchema, TabsModelSchema } from "@/shared/tabs";
import { z } from "zod";

import { agentCloseOnList } from "./agent-tab-closes";
import {
  createKeptStateStore,
  rewriteFolderAddresses,
  STANDING_WRITES_APART_MS,
} from "./kept-state";

let dir: string;

beforeEach(() => {
  dir = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "kept-state-")),
  );
});

afterEach(() => {
  fs.rmSync(dir, { force: true, recursive: true });
});

const read = (file: string): unknown =>
  JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));

it("writes each key to its file on flush, and reads them back in a new store", () => {
  const store = createKeptStateStore(() => dir);
  store.set("layout", "app-tabs.v3", { tabs: [] });
  store.set("view", "zoom.v1", 1.25);
  expect(fs.readdirSync(dir)).toEqual([]);

  store.flush();

  expect(fs.readdirSync(dir).toSorted()).toMatchInlineSnapshot(`
    [
      "layout.json",
      "view.json",
    ]
  `);
  expect(read("view.json")).toEqual({ "zoom.v1": 1.25 });
  expect(createKeptStateStore(() => dir).snapshot()).toEqual({
    groups: {},
    layout: { "app-tabs.v3": { tabs: [] } },
    view: { "zoom.v1": 1.25 },
  });
});

it("leaves a file it could not read as it is", () => {
  fs.writeFileSync(
    path.join(dir, "layout.json"),
    JSON.stringify({ "app-tabs.v3": { tabs: ["kept"] } }),
  );
  const readFileSync = fs.readFileSync;
  const held = vi.spyOn(fs, "readFileSync").mockImplementation((...args) => {
    if (args[0] === path.join(dir, "layout.json")) {
      throw Object.assign(new Error("resource busy"), { code: "EBUSY" });
    }
    return readFileSync(...args);
  });
  const store = createKeptStateStore(() => dir);
  store.set("layout", "sidebar.v1", 240);
  store.set("view", "zoom.v1", 1.25);
  store.flush();
  held.mockRestore();

  expect(read("layout.json")).toEqual({ "app-tabs.v3": { tabs: ["kept"] } });
  expect(read("view.json")).toEqual({ "zoom.v1": 1.25 });
});

it("writes each file into the folder named for it, making the folder", () => {
  const left = path.join(dir, "left");
  const laidOut = path.join(dir, "laid-out");
  const dirOf = (file: string) => (file === "layout" ? left : laidOut);
  const store = createKeptStateStore(dirOf);
  store.set("layout", "app-tabs.v3", { tabs: [] });
  store.set("view", "zoom.v1", 1.25);

  store.flush();

  expect(fs.readdirSync(left)).toEqual(["layout.json"]);
  expect(fs.readdirSync(laidOut)).toEqual(["view.json"]);
  expect(createKeptStateStore(dirOf).snapshot()).toMatchObject({
    layout: { "app-tabs.v3": { tabs: [] } },
    view: { "zoom.v1": 1.25 },
  });
});

it("rewrites only the files that changed", () => {
  const store = createKeptStateStore(() => dir);
  store.set("layout", "app-tabs.v3", { tabs: [] });
  store.flush();
  store.set("view", "zoom.v1", 2);
  store.flush();
  fs.rmSync(path.join(dir, "layout.json"));

  store.set("view", "zoom.v1", 1);
  store.flush();

  expect(fs.existsSync(path.join(dir, "layout.json"))).toBe(false);
});

it("removes a key set to undefined", () => {
  const store = createKeptStateStore(() => dir);
  store.set("view", "zoom.v1", 2);
  store.set("view", "pane-share.v1", 0.5);
  store.set("view", "zoom.v1", undefined);
  store.flush();

  expect(read("view.json")).toEqual({ "pane-share.v1": 0.5 });
});

it.each([
  ["not JSON", "{ tabs"],
  ["JSON that is not an object", "[1, 2]"],
])("sets aside a file that is %s before writing a new one", (_, contents) => {
  vi.useFakeTimers({ now: 1000 });
  fs.writeFileSync(path.join(dir, "layout.json"), contents);
  fs.writeFileSync(
    path.join(dir, "view.json"),
    JSON.stringify({ "zoom.v1": 1.5 }),
  );
  const store = createKeptStateStore(() => dir);

  expect(store.snapshot()).toMatchObject({
    layout: {},
    view: { "zoom.v1": 1.5 },
  });
  store.set("layout", "sidebar.v1", 240);
  store.flush();
  vi.useRealTimers();

  expect(fs.readdirSync(dir).toSorted()).toEqual([
    "layout.json",
    "layout.json.corrupt-1000",
    "view.json",
  ]);
  expect(
    fs.readFileSync(path.join(dir, "layout.json.corrupt-1000"), "utf8"),
  ).toBe(contents);
  expect(read("layout.json")).toEqual({ "sidebar.v1": 240 });
});

it("keeps five of a file set aside at every launch, the first among them", () => {
  vi.useFakeTimers();
  for (const now of [1, 2, 3, 4, 5, 6, 7]) {
    vi.setSystemTime(now);
    fs.writeFileSync(path.join(dir, "layout.json"), "");
    createKeptStateStore(() => dir).snapshot();
  }
  vi.useRealTimers();

  expect(fs.readdirSync(dir).toSorted()).toEqual(
    [1, 4, 5, 6, 7].map((time) => `layout.json.corrupt-${time.toString()}`),
  );
});

it("writes nothing over a corrupt file it could not set aside", () => {
  fs.writeFileSync(path.join(dir, "layout.json"), "{ tabs");
  const renamed = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
    throw Object.assign(new Error("not permitted"), { code: "EPERM" });
  });
  const store = createKeptStateStore(() => dir);
  store.set("layout", "sidebar.v1", 240);
  store.flush();
  renamed.mockRestore();

  expect(fs.readFileSync(path.join(dir, "layout.json"), "utf8")).toBe("{ tabs");
});

it("leaves no temporary file behind", () => {
  const store = createKeptStateStore(() => dir);
  store.set("view", "zoom.v1", 1);
  store.flush();

  expect(fs.readdirSync(dir)).toEqual(["view.json"]);
});

describe("the Files addresses a window is left on", () => {
  /** Where the person left off: a tab per Files address, and one on a chat. */
  function writeLayout() {
    fs.writeFileSync(
      path.join(dir, "layout.json"),
      JSON.stringify({
        "window-tabs.v9": {
          tabs: [
            {
              href: `/files?path=&root=${encodeURIComponent("/data/workspace/Chats/Quiet dishwashers")}`,
            },
            {
              href: `/files?file=${encodeURIComponent("/data/workspace/report.pdf")}&path=&root=~`,
            },
            { href: "/files?path=Documents%2F&root=~" },
            // As the router writes a search, each space a `+`.
            { href: folderHref("/data/workspace/Chats/Garden plans") },
            { href: "/chats/c1" },
          ],
        },
        "zoom.v1": 1,
      }),
    );
  }

  const moved = (hostPath: string) =>
    hostPath.replace("/data/workspace", "/Users/sam/Documents/Instrument");

  it("names each address's folder and file where a move took them", () => {
    writeLayout();

    const done = rewriteFolderAddresses(dir, moved);

    expect(createKeptStateStore(() => dir).snapshot().layout)
      .toMatchInlineSnapshot(`
        {
          "window-tabs.v9": {
            "tabs": [
              {
                "href": "/files?path=&root=%2FUsers%2Fsam%2FDocuments%2FInstrument%2FChats%2FQuiet%20dishwashers",
              },
              {
                "href": "/files?file=%2FUsers%2Fsam%2FDocuments%2FInstrument%2Freport.pdf&path=&root=~",
              },
              {
                "href": "/files?path=Documents%2F&root=~",
              },
              {
                "href": "/files?path=&root=%2FUsers%2Fsam%2FDocuments%2FInstrument%2FChats%2FGarden+plans",
              },
              {
                "href": "/chats/c1",
              },
            ],
          },
          "zoom.v1": 1,
        }
      `);
    expect(done).toEqual([
      `wrote 3 address(es) where they went in ${path.join(dir, "layout.json")}`,
    ]);
  });

  it("writes nothing on the run after, and nothing where there is no file", () => {
    expect(rewriteFolderAddresses(dir, moved)).toEqual([]);
    expect(fs.existsSync(path.join(dir, "layout.json"))).toBe(false);
    writeLayout();
    rewriteFolderAddresses(dir, moved);
    const written = fs.readFileSync(path.join(dir, "layout.json"), "utf8");

    expect(rewriteFolderAddresses(dir, moved)).toEqual([]);
    expect(fs.readFileSync(path.join(dir, "layout.json"), "utf8")).toBe(
      written,
    );
  });
});

it("writes where a folder went in what each window keeps for itself too", () => {
  const windows = path.join(dir, "windows");
  fs.mkdirSync(windows);
  fs.writeFileSync(
    path.join(windows, "w1.json"),
    JSON.stringify({ "app-tabs.v3": { pathname: "/files?root=/old/a" } }),
  );

  const done = rewriteFolderAddresses(dir, (hostPath) =>
    hostPath.replace("/old", "/new"),
  );

  expect(done).toHaveLength(1);
  expect(read("windows/w1.json")).toEqual({
    "app-tabs.v3": { pathname: "/files?root=%2Fnew%2Fa" },
  });
});

it("writes nothing it was told to drop, for a file about to be removed", () => {
  vi.useFakeTimers();
  const store = createKeptStateStore(() => dir);
  store.set("layout", "app-tabs.v3", { tabs: [] });
  store.discard();
  vi.runAllTimers();
  vi.useRealTimers();
  expect(fs.existsSync(path.join(dir, "layout.json"))).toBe(false);
});

/** A launch of this build, on the folder under test. */
async function launch() {
  vi.resetModules();
  // This test's folder: a write an earlier test left waiting lands in its own.
  const launchedIn = dir;
  vi.doMock("@/electron-main/lib/get-workspace-folder", () => ({
    workspaceWindowDir: () => launchedIn,
  }));
  vi.doMock("electron", () => ({
    BrowserWindow: { getAllWindows: () => [] },
    ipcMain: { on: () => undefined },
  }));
  return import("./kept-state");
}

afterEach(() => {
  vi.doUnmock("@/electron-main/lib/get-workspace-folder");
  vi.doUnmock("electron");
});

it("keeps an address a move at launch rewrote, once a window that was open writes again", async () => {
  const from = path.join(dir, "Garden");
  const to = path.join(dir, "Yard");
  const tabsAt = (folder: string) => ({ tabs: [{ href: folderHref(folder) }] });
  fs.mkdirSync(path.join(dir, "windows"));
  fs.writeFileSync(
    path.join(dir, "windows/open.json"),
    JSON.stringify({ [APP_TABS_KEY]: tabsAt(from) }),
  );
  const store = await launch();
  const group = `${WINDOW_TABS_KEY}/group:a`;
  store.getWindowKeptState("open", APP_TABS_KEY);
  store.setKeptState("groups", group, tabsAt(from));
  store.flushKeptState();

  store.rewriteFolderAddresses(dir, (hostPath) => hostPath.replace(from, to));
  store.setWindowKeptState("open", SIDEBAR_OPEN_KEY, false);
  store.setKeptState("groups", "other", 1);
  store.flushKeptState();

  expect(read("windows/open.json")).toMatchObject({
    [APP_TABS_KEY]: tabsAt(to),
  });
  expect(read("groups.json")).toMatchObject({ [group]: tabsAt(to) });
});

it("moves the paths the windows keep while they are open, and tells each what is its own", async () => {
  const from = path.join(dir, "Garden");
  const to = path.join(dir, "Yard");
  const tabsAt = (folder: string) => ({ tabs: [{ href: folderHref(folder) }] });
  fs.mkdirSync(path.join(dir, "windows"));
  for (const id of ["open", "closed"]) {
    fs.writeFileSync(
      path.join(dir, `windows/${id}.json`),
      JSON.stringify({ [APP_TABS_KEY]: tabsAt(from) }),
    );
  }
  const { getWindowKeptState, moveKeptPaths, setKeptState } = await launch();
  setKeptState("groups", `${WINDOW_TABS_KEY}/group:a`, tabsAt(from));
  setKeptState("view", "folders", { [from]: "list" });
  const { BrowserWindow } = await import("electron");
  const { nameAppWindow } = await import("../../windows/app-window-ids");
  const pageOf = (id: number) => ({
    id,
    isDestroyed: () => false,
    send: vi.fn(),
  });
  const [open, spare] = [pageOf(1), pageOf(2)];
  nameAppWindow(open.id, "open");
  vi.spyOn(BrowserWindow, "getAllWindows").mockReturnValue(
    // Only the page of each is read.
    [{ webContents: open }, { webContents: spare }] as never,
  );

  const moved = { exceptTab: "tab_a", moves: [{ from, to }] };
  moveKeptPaths((hostPath) => hostPath.replace(from, to), moved);

  const shared = [
    ["groups", `${WINDOW_TABS_KEY}/group:a`, tabsAt(to)],
    ["view", "folders", { [to]: "list" }],
  ];
  expect(open.send.mock.calls).toEqual([
    [
      KEPT_STATE_CHANNEL.tabsChanged,
      { changes: [...shared, ["window", APP_TABS_KEY, tabsAt(to)]], moved },
    ],
  ]);
  // A window that names none of its own hears what every window shares.
  expect(spare.send.mock.calls).toEqual([
    [KEPT_STATE_CHANNEL.tabsChanged, { changes: shared, moved }],
  ]);
  // And one closed to come back comes back where the folder is.
  expect(getWindowKeptState("closed", APP_TABS_KEY)).toEqual(tabsAt(to));
});

it("writes what a window kept a moment before the process exits, however it ends", async () => {
  const before = process.listeners("exit");
  const { setKeptState, setWindowKeptState } = await launch();
  setKeptState("view", "zoom.v1", 1.25);
  setWindowKeptState("open", "sidebar.v1", 240);

  for (const listener of process.listeners("exit")) {
    if (!before.includes(listener)) {
      listener(0);
    }
  }

  expect(read("view.json")).toMatchObject({ "zoom.v1": 1.25 });
  expect(read("windows/open.json")).toMatchObject({ "sidebar.v1": 240 });
});

it("moves no kept file's tabs when working out another's move fails", async () => {
  fs.mkdirSync(path.join(dir, "windows"));
  fs.writeFileSync(
    path.join(dir, "windows/open.json"),
    JSON.stringify({ "tab-group-list.v2": ["group:a"] }),
  );
  const member = {
    focused: 0,
    sides: [{ tabs: [{ id: "t1", kind: "page" }], up: "t1" }],
  };
  fs.writeFileSync(
    path.join(dir, "groups.json"),
    JSON.stringify({ "tab-groups.v3/group:a": member }),
  );
  const actual = await vi.importActual<typeof import("./tab-ids-migration")>(
    "./tab-ids-migration",
  );
  vi.doMock("./tab-ids-migration", () => ({
    ...actual,
    movedTabKeys: (
      keys: Record<string, unknown>,
      newIds: Map<string, string>,
    ) => {
      if ("tab-group-list.v2" in keys) {
        throw new Error("unreadable");
      }
      return actual.movedTabKeys(keys, newIds);
    },
  }));
  try {
    const { getKeptState, getWindowKeptState } = await launch();
    expect(getKeptState("groups", "tab-groups.v4/group:a")).toBeUndefined();
    expect(getWindowKeptState("open", "tab-group-list.v3")).toBeUndefined();
    expect(getKeptState("groups", "tab-groups.v3/group:a")).toEqual(member);
  } finally {
    vi.doUnmock("./tab-ids-migration");
  }
});

it("finds the chat that opened a file's tab by its page's id", async () => {
  fs.mkdirSync(path.join(dir, "windows"));
  fs.writeFileSync(
    path.join(dir, "windows/open.json"),
    JSON.stringify({
      "tab-group-list.v3": ["group:a"],
      "tab-groups.v4/page:file-tab": {
        focused: 0,
        sides: [
          { tabs: [{ id: "hosted", kind: "page", visitId: "file-page" }] },
        ],
      },
    }),
  );
  fs.writeFileSync(
    path.join(dir, "groups.json"),
    JSON.stringify({
      "tab-groups.v4/group:a": {
        focused: 0,
        sides: [
          {
            tabs: [
              {
                id: "file-tab",
                kind: "screen",
                openedBy: "chat-a",
                visitId: "file-screen",
              },
            ],
          },
        ],
      },
    }),
  );
  const { keptOpenerOfTab } = await launch();
  expect(keptOpenerOfTab("file-tab")).toBe("chat-a");
  expect(keptOpenerOfTab("file-screen")).toBe("chat-a");
  expect(keptOpenerOfTab("file-page")).toBe("chat-a");
  expect(keptOpenerOfTab("someone-elses")).toBeUndefined();
});

it("reads the drawn pages once to find who opened a file's tab, however many tabs there are", async () => {
  fs.mkdirSync(path.join(dir, "windows"));
  const drawnFor = (tab: string, page: string) => ({
    [`${WINDOW_TABS_KEY}/page:${tab}`]: {
      focused: 0,
      sides: [{ tabs: [{ id: page, kind: "page" }] }],
    },
  });
  fs.writeFileSync(
    path.join(dir, "windows/open.json"),
    JSON.stringify({
      [TAB_GROUPS_KEY]: ["group:a"],
      ...drawnFor("file-a", "page-a"),
      ...drawnFor("file-b", "page-b"),
    }),
  );
  fs.writeFileSync(
    path.join(dir, "groups.json"),
    JSON.stringify({
      [`${WINDOW_TABS_KEY}/group:a`]: {
        focused: 0,
        sides: [
          {
            tabs: [
              { id: "one", kind: "screen" },
              { id: "two", kind: "screen" },
              { id: "file-a", kind: "screen", openedBy: "chat-a" },
              { id: "file-b", kind: "screen", openedBy: "chat-b" },
            ],
          },
        ],
      },
    }),
  );
  const pageRead = vi.fn();
  vi.doMock("@/shared/kept-state", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/shared/kept-state")>();
    return {
      ...actual,
      drawnInOfMember: (member: string, kept: unknown) => {
        const drawnIn = actual.drawnInOfMember(member, kept);
        if (drawnIn !== undefined) {
          pageRead();
        }
        return drawnIn;
      },
    };
  });
  try {
    const { keptOpenerOfTab } = await launch();
    pageRead.mockClear();
    expect(keptOpenerOfTab("page-b")).toBe("chat-b");
    expect(pageRead).toHaveBeenCalledTimes(2);
  } finally {
    vi.doUnmock("@/shared/kept-state");
  }
});

// An earlier build kept a page that became its file's tab under the file
// screen's id, with the id agents held as `agentId`, and the page the tab
// draws in a group named for that screen in the window's own file.
it("moves the tabs an earlier build kept to the ids agents held, once, at launch", async () => {
  fs.mkdirSync(path.join(dir, "windows"));
  const windowBefore = {
    "tab-group-list.v2": ["group:a"],
    "tab-groups.v3/page:file-screen": {
      focused: 0,
      sides: [{ tabs: [{ id: "file-page", kind: "page" }], up: "file-page" }],
    },
  };
  fs.writeFileSync(
    path.join(dir, "windows/open.json"),
    JSON.stringify(windowBefore),
  );
  fs.writeFileSync(
    path.join(dir, "groups.json"),
    JSON.stringify({
      "tab-groups.v3/group:a": {
        focused: 0,
        sides: [
          {
            tabs: [
              {
                agentId: "file-page",
                href: "/files?file=%2Freport.html",
                id: "file-screen",
                kind: "screen",
                openedBy: "chat-a",
              },
            ],
            up: "file-screen",
          },
        ],
      },
    }),
  );
  const { getKeptState, getWindowKeptState, keptOpenerOfTab } = await launch();
  expect(getKeptState("groups", "tab-groups.v4/group:a")).toMatchObject({
    sides: [
      {
        tabs: [{ id: "file-page", visitId: "file-screen" }],
        up: "file-page",
      },
    ],
  });
  expect(getWindowKeptState("open", "tab-group-list.v3")).toEqual(["group:a"]);
  expect(
    getWindowKeptState("open", "tab-groups.v4/page:file-page"),
  ).toMatchObject({
    sides: [
      {
        tabs: [{ id: "file-screen", visitId: "file-page" }],
        up: "file-screen",
      },
    ],
  });
  expect(keptOpenerOfTab("file-page")).toBe("chat-a");
  expect(keptOpenerOfTab("file-screen")).toBe("chat-a");
  // The keys an older build reads are left as they were.
  expect(getWindowKeptState("open", "tab-group-list.v2")).toEqual(["group:a"]);
});

it("moves a file's tabs once, though its new keys empty in use", async () => {
  fs.writeFileSync(
    path.join(dir, "layout.json"),
    JSON.stringify({
      "closes-waiting.v1": [
        { id: "entry", kind: "tab", tab: { id: "t1", kind: "page" } },
      ],
    }),
  );
  const first = await launch();
  expect(first.getKeptState("layout", "closes-waiting.v2")).toHaveLength(1);
  // The first window takes the closes waiting.
  first.setKeptState("layout", "closes-waiting.v2", undefined);
  first.flushKeptState();

  const second = await launch();
  expect(second.getKeptState("layout", "closes-waiting.v2")).toBeUndefined();
});

describe("whether a window's sidebar is out", () => {
  const writeWindow = (id: string, keys: object) => {
    fs.mkdirSync(path.join(dir, "windows"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, `windows/${id}.json`),
      JSON.stringify(keys),
    );
  };

  it("starts each window kept before as every window shared it, once, and a new window with none", async () => {
    fs.writeFileSync(
      path.join(dir, "view.json"),
      JSON.stringify({ [SIDEBAR_OPEN_KEY]: false }),
    );
    writeWindow("open", { [TAB_GROUPS_KEY]: [] });
    writeWindow("closed", { [TAB_GROUPS_KEY]: [] });
    writeWindow("toggled", { [SIDEBAR_OPEN_KEY]: true });

    const first = await launch();
    first.setWindowKeptState("new", TAB_GROUPS_KEY, []);
    expect(first.getKeptState("view", SIDEBAR_OPEN_KEY)).toBe(false);

    expect(
      ["open", "closed", "toggled", "new"].map((id) =>
        first.getWindowKeptState(id, SIDEBAR_OPEN_KEY),
      ),
    ).toEqual([false, false, true, undefined]);
    first.flushKeptState();

    writeWindow("later", { [TAB_GROUPS_KEY]: [] });
    const second = await launch();
    second.getKeptState("view", SIDEBAR_OPEN_KEY);

    expect(second.getWindowKeptState("later", SIDEBAR_OPEN_KEY)).toBe(
      undefined,
    );
  });

  it("writes nothing to a window where the windows shared no value", async () => {
    writeWindow("open", { [TAB_GROUPS_KEY]: [] });

    const { getKeptState, getWindowKeptState } = await launch();
    getKeptState("view", SIDEBAR_OPEN_KEY);

    expect(getWindowKeptState("open", SIDEBAR_OPEN_KEY)).toBeUndefined();
  });
});

describe("a tab group's lifetime", () => {
  const member = (tabs: string[]) => ({
    focused: 0,
    sides: [{ tabs: tabs.map((id) => ({ id, kind: "page" })) }],
  });

  beforeEach(() => {
    fs.mkdirSync(path.join(dir, "windows"));
    fs.writeFileSync(
      path.join(dir, "windows/open.json"),
      JSON.stringify({ "tab-group-list.v3": ["group:a", "group:empty"] }),
    );
    fs.writeFileSync(
      path.join(dir, "windows/closed.json"),
      JSON.stringify({ "tab-group-list.v3": ["group:b"] }),
    );
    fs.writeFileSync(
      path.join(dir, "groups.json"),
      JSON.stringify({
        "tab-groups.v4/-": member(["t0"]),
        "tab-groups.v4/group:a": member(["t1"]),
        "tab-groups.v4/group:b": member(["t2"]),
        "tab-groups.v4/group:empty": { ...member([]), pinned: true },
        "tab-groups.v4/group:gone": member(["t3"]),
        "tab-groups.v4/site:s": member(["t4"]),
      }),
    );
  });

  it("starts a launch with only the groups some window lists, and that have tabs", async () => {
    const { getKeptState } = await launch();
    expect(getKeptState("groups", "tab-groups.v4/group:gone")).toBeUndefined();
    expect(getKeptState("groups", "tab-groups.v4/group:empty")).toBeUndefined();
    expect(getKeptState("groups", "tab-groups.v4/site:s")).toBeUndefined();
    for (const kept of ["-", "group:a", "group:b"]) {
      expect(getKeptState("groups", `tab-groups.v4/${kept}`)).toBeDefined();
    }
  });

  // The launch looks at its front window's file before the windows' state is read.
  it.each(["open", "closed"])(
    "outlives a damaged file of its window %s, listed in the window a launch brings back in front",
    async (damaged) => {
      fs.writeFileSync(path.join(dir, `windows/${damaged}.json`), "");
      const kept = await launch();
      kept.peekWindowKeptState("open", "card-insets.v1");
      kept.listStrandedTabGroups("open");
      expect(kept.getWindowKeptState("open", "tab-group-list.v3")).toEqual(
        damaged === "open"
          ? ["group:a", "group:gone", "site:s"]
          : ["group:a", "group:empty", "group:b", "group:gone", "site:s"],
      );
      kept.forgetWindowKeptState("closed");
      for (const group of ["group:a", "group:gone"]) {
        expect(
          kept.getKeptState("groups", `tab-groups.v4/${group}`),
        ).toBeDefined();
      }
    },
  );

  it("starts a launch with no page an agent opened with no tab, the person's kept", async () => {
    const groups = JSON.parse(
      fs.readFileSync(path.join(dir, "groups.json"), "utf8"),
    ) as Record<string, unknown>;
    fs.writeFileSync(
      path.join(dir, "groups.json"),
      JSON.stringify({
        ...groups,
        "tab-groups.v4/-": {
          focused: 0,
          sides: [
            {
              tabs: [
                { id: "t0", kind: "page" },
                { id: "t5", kind: "page", openedBy: "2026-12-01-read" },
              ],
            },
          ],
        },
      }),
    );
    const { getKeptState } = await launch();
    expect(getKeptState("groups", "tab-groups.v4/-")).toEqual(member(["t0"]));
  });

  it("ends with the window that last listed it, once that window is forgotten", async () => {
    const { forgetWindowKeptState, getKeptState } = await launch();
    forgetWindowKeptState("closed");
    expect(getKeptState("groups", "tab-groups.v4/group:b")).toBeUndefined();
    expect(getKeptState("groups", "tab-groups.v4/group:a")).toBeDefined();
  });

  it("stays while a window just opened on it lists it, before it loads", async () => {
    const { forgetWindowKeptState, getKeptState, setWindowKeptState } =
      await launch();
    setWindowKeptState("new", "tab-group-list.v3", ["group:b"]);
    forgetWindowKeptState("closed");
    expect(getKeptState("groups", "tab-groups.v4/group:b")).toBeDefined();
  });

  it("stays while carried whole to a window that has yet to take it, after the window it left is forgotten", async () => {
    const { forgetWindowKeptState, getKeptState, listCarriedGroup } =
      await launch();
    // Read once first: the launch's sweep of groups no window lists tells
    // the windows too.
    getKeptState("groups", "tab-groups.v4/group:a");
    const { publisher } = await import("@/electron-main/rpc/publisher");
    const publish = vi.spyOn(publisher, "publish");
    const contents = { isDestroyed: () => false, send: vi.fn() };
    listCarriedGroup("slow", contents as unknown as Electron.WebContents, "t1");
    // Every window hears the groups open elsewhere changed, as for any
    // change to a window's list.
    expect(publish).toHaveBeenCalledWith("window.tab-groups-changed", null);
    forgetWindowKeptState("open");
    expect(getKeptState("groups", "tab-groups.v4/group:a")).toBeDefined();
    expect(contents.send).toHaveBeenCalledWith("kept-state:tabs-changed", {
      changes: [["window", "tab-group-list.v3", ["group:a"]]],
    });
  });

  it("comes off a closed window's list once an open window lists it", async () => {
    const handlers = new Map<string, (...args: unknown[]) => void>();
    vi.resetModules();
    // This test's folder: a write an earlier test left waiting lands in its own.
    const launchedIn = dir;
    vi.doMock("@/electron-main/lib/get-workspace-folder", () => ({
      workspaceWindowDir: () => launchedIn,
    }));
    vi.doMock("electron", () => ({
      BrowserWindow: { getAllWindows: () => [] },
      ipcMain: {
        on: (channel: string, handler: (...args: unknown[]) => void) => {
          handlers.set(channel, handler);
        },
      },
    }));
    const { changeWindowKept, getWindowKeptState, serveKeptState } =
      await import("./kept-state");
    const { nameAppWindow } =
      await import("@/electron-main/windows/app-window-ids");
    nameAppWindow(1, "open");
    serveKeptState();
    // A write of the window's own list is not kept: main is its one writer.
    handlers.get("kept-state:set")?.(
      { sender: { id: 1 } },
      "window",
      "tab-group-list.v3",
      ["group:a", "group:b", "group:c"],
    );
    expect(getWindowKeptState("closed", "tab-group-list.v3")).toEqual([
      "group:b",
    ]);
    changeWindowKept("open", "tab-group-list.v3", {
      arg: { group: "group:b", place: { after: "group:a" } },
      op: "listGroup",
    });
    expect(getWindowKeptState("closed", "tab-group-list.v3")).toEqual([]);
    expect(getWindowKeptState("open", "tab-group-list.v3")).toEqual([
      "group:a",
      "group:b",
      "group:empty",
    ]);
  });

  it("records a window's write of the app's zoom as a setting the person changed", async () => {
    const handlers = new Map<string, (...args: unknown[]) => void>();
    const recordPersonAction = vi.fn();
    vi.resetModules();
    const launchedIn = dir;
    vi.doMock("@/electron-main/lib/get-workspace-folder", () => ({
      workspaceWindowDir: () => launchedIn,
    }));
    vi.doMock("@/electron-main/lib/actions", () => ({ recordPersonAction }));
    vi.doMock("electron", () => ({
      BrowserWindow: { getAllWindows: () => [] },
      ipcMain: {
        on: (channel: string, handler: (...args: unknown[]) => void) => {
          handlers.set(channel, handler);
        },
      },
    }));
    const { serveKeptState } = await import("./kept-state");
    serveKeptState();
    const set = handlers.get("kept-state:set");
    // The recorder is loaded when a write comes, so each call lands a beat on.
    set?.({ sender: { id: 1 } }, "view", "zoom.v1", 1.5);
    await vi.waitFor(() => {
      expect(recordPersonAction.mock.calls).toEqual([
        [{ kind: "setting", name: "Text size", value: "150%" }],
      ]);
    });
    // Any other view the person likes is no setting with a name.
    set?.({ sender: { id: 1 } }, "view", "side-panel-width.v1", 300);
    // Back at the default, the window clears what it kept.
    set?.({ sender: { id: 1 } }, "view", "zoom.v1", undefined);
    await vi.waitFor(() => {
      expect(recordPersonAction.mock.calls).toEqual([
        [{ kind: "setting", name: "Text size", value: "150%" }],
        [{ kind: "setting", name: "Text size", value: "100%" }],
      ]);
    });
  });
});

describe("writing a beat later", () => {
  /** Once no write is left on its way, by the temporary files beside the kept ones. */
  const settled = () =>
    vi.waitFor(() => {
      expect(
        fs.readdirSync(dir).filter((name) => name.endsWith(".tmp")),
      ).toEqual([]);
    });

  /** A write a beat later, started and still on its way. */
  const startWrite = (store: ReturnType<typeof createKeptStateStore>) => {
    vi.useFakeTimers();
    store.set("layout", "a", "on its way");
    vi.advanceTimersByTime(250);
    vi.useRealTimers();
  };

  it("writes a burst of changes once, as compact JSON", async () => {
    const store = createKeptStateStore(() => dir);
    store.set("layout", "a", 1);
    store.set("layout", "b", [2]);

    await vi.waitFor(() => {
      expect(fs.readFileSync(path.join(dir, "layout.json"), "utf8")).toBe(
        '{"a":1,"b":[2]}\n',
      );
    });
  });

  it("waits longer to write only where a tab stands, and no longer once another change comes", async () => {
    const store = createKeptStateStore(() => dir);
    const standing = (value: number) => {
      store.set("layout", "a", value, { isStanding: true });
    };
    vi.useFakeTimers();
    const write = vi.spyOn(fs.promises, "writeFile");
    standing(1);
    await vi.advanceTimersByTimeAsync(250);
    await vi.waitFor(() => {
      expect(write).toHaveBeenCalledTimes(1);
    });

    for (let value = 2; value < 20; value += 1) {
      standing(value);
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(write).toHaveBeenCalledTimes(1);

    store.set("layout", "b", "a tab opened");
    await vi.advanceTimersByTimeAsync(250);
    await vi.waitFor(() => {
      expect(write).toHaveBeenCalledTimes(2);
    });

    standing(20);
    await vi.advanceTimersByTimeAsync(STANDING_WRITES_APART_MS);
    await vi.waitFor(() => {
      expect(write).toHaveBeenCalledTimes(3);
    });
    write.mockRestore();
    vi.useRealTimers();
    await settled();
    expect(read("layout.json")).toEqual({ a: 20, b: "a tab opened" });
  });

  it("never lands a write over one made after it", async () => {
    const store = createKeptStateStore(() => dir);
    startWrite(store);
    store.set("layout", "a", "later");
    store.flush();
    await settled();

    expect(read("layout.json")).toEqual({ a: "later" });
  });

  it("writes at once, for a quit, what was on its way", async () => {
    const store = createKeptStateStore(() => dir);
    startWrite(store);
    store.flush();

    expect(read("layout.json")).toEqual({ a: "on its way" });
    await settled();
    expect(read("layout.json")).toEqual({ a: "on its way" });
  });

  it("lands nothing on its way for a file that was dropped", async () => {
    const store = createKeptStateStore(() => dir);
    startWrite(store);
    store.discard();
    await settled();

    expect(fs.existsSync(path.join(dir, "layout.json"))).toBe(false);
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});

it("keeps every tab group while a window's file cannot be read", async () => {
  fs.mkdirSync(path.join(dir, "windows"));
  const held = path.join(dir, "windows", "held.json");
  fs.writeFileSync(held, JSON.stringify({ "tab-group-list.v3": ["group:a"] }));
  const group = {
    focused: 0,
    sides: [{ tabs: [{ id: "t1", kind: "page" }] }],
  };
  fs.writeFileSync(
    path.join(dir, "groups.json"),
    JSON.stringify({ "tab-groups.v4/group:a": group }),
  );
  vi.resetModules();
  // This test's folder: a write an earlier test left waiting lands in its own.
  const launchedIn = dir;
  vi.doMock("@/electron-main/lib/get-workspace-folder", () => ({
    workspaceWindowDir: () => launchedIn,
  }));
  vi.doMock("electron", () => ({
    BrowserWindow: { getAllWindows: () => [] },
    ipcMain: { on: () => undefined },
  }));
  const readFileSync = fs.readFileSync;
  const busy = vi.spyOn(fs, "readFileSync").mockImplementation((...args) => {
    if (args[0] === held) {
      throw Object.assign(new Error("resource busy"), { code: "EBUSY" });
    }
    return readFileSync(...args);
  });
  try {
    const kept = await import("./kept-state");
    expect(kept.getKeptState("groups", "tab-groups.v4/group:a")).toEqual(group);
    kept.flushKeptState();
  } finally {
    busy.mockRestore();
    vi.doUnmock("@/electron-main/lib/get-workspace-folder");
    vi.doUnmock("electron");
  }
  expect(read("groups.json")).toEqual({
    "tab-groups.v4/group:a": group,
    "tab-ids-moved.v1": true,
  });
});

describe("an agent's close on the closed list", () => {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  /** The open window's page, which main tells what it keeps. */
  const page = { id: 1, isDestroyed: () => false, send: vi.fn() };
  const state: WindowTabs = {
    activeByGroup: {},
    groups: {},
    tabs: [
      { group: "group:a", href: "/settings", id: "a1", kind: "screen" },
      { group: "group:z", href: "/bookmarks", id: "z1", kind: "screen" },
    ],
  };
  const fresh = { recentlyClosed: [], selectedId: null, tabs: [] };

  /** A launch with the window `open` open, listing `group:a`, and main serving the windows. */
  async function launchServing() {
    vi.resetModules();
    handlers.clear();
    page.send.mockClear();
    fs.mkdirSync(path.join(dir, "windows"));
    fs.writeFileSync(
      path.join(dir, "windows/open.json"),
      JSON.stringify({
        "app-tabs.v3": fresh,
        "tab-group-list.v3": ["group:a"],
      }),
    );
    // This test's folder: a write an earlier test left waiting lands in its own.
    const launchedIn = dir;
    vi.doMock("@/electron-main/lib/get-workspace-folder", () => ({
      workspaceWindowDir: () => launchedIn,
    }));
    vi.doMock("electron", () => ({
      BrowserWindow: { getAllWindows: () => [{ webContents: page }] },
      ipcMain: {
        on: (channel: string, handler: (...args: unknown[]) => void) => {
          handlers.set(channel, handler);
        },
      },
    }));
    const kept = await import("./kept-state");
    const { nameAppWindow } =
      await import("@/electron-main/windows/app-window-ids");
    nameAppWindow(page.id, "open");
    kept.serveKeptState();
    return { ...kept, nameAppWindow };
  }

  afterEach(() => {
    vi.doUnmock("@/electron-main/lib/get-workspace-folder");
    vi.doUnmock("electron");
  });

  const closedIds = (value: unknown) =>
    TabsModelSchema.parse(value).recentlyClosed.map((entry) => entry.id);

  it("goes on the window's list, which keeps no write of the window's own", async () => {
    const { changeAppTabs, getWindowKeptState, putOnClosedList } =
      await launchServing();
    const add = agentCloseOnList(
      state,
      { group: "group:a", keeps: true, tab: "a1" },
      TabIdSchema.parse("agent"),
    );
    putOnClosedList("group:a", add ?? ((model) => model));
    expect(closedIds(getWindowKeptState("open", APP_TABS_KEY))).toEqual([
      "agent",
    ]);
    // The window is told its tabs as main keeps them now.
    expect(page.send.mock.calls).toMatchObject([
      [
        "kept-state:tabs-changed",
        {
          changes: [
            [
              "window",
              APP_TABS_KEY,
              {
                recentlyClosed: [{ id: "agent" }],
                tabs: [{ pathname: "/chats" }],
              },
            ],
          ],
        },
      ],
    ]);
    // A write of the window's own, as an earlier build's page sent, is not kept.
    handlers.get("kept-state:set")?.(
      { sender: page },
      "window",
      APP_TABS_KEY,
      fresh,
    );
    expect(closedIds(getWindowKeptState("open", APP_TABS_KEY))).toEqual([
      "agent",
    ]);
    // The window's reopen, asked by name, takes it off.
    changeAppTabs(
      "open",
      appTabCommand("closedChanged", { added: [], forgotten: ["agent"] }),
    );
    expect(closedIds(getWindowKeptState("open", APP_TABS_KEY))).toEqual([]);
  });

  it("keeps no write of a tab group's tabs from a window, which asks each change by name", async () => {
    const { getKeptState, getWindowKeptState } = await launchServing();
    for (const file of ["groups", "window"]) {
      handlers.get("kept-state:set")?.(
        { sender: page },
        file,
        `${WINDOW_TABS_KEY}/group:a`,
        { sides: [] },
      );
    }
    expect(
      getKeptState("groups", `${WINDOW_TABS_KEY}/group:a`),
    ).toBeUndefined();
    expect(
      getWindowKeptState("open", `${WINDOW_TABS_KEY}/group:a`),
    ).toBeUndefined();
  });

  it("waits for the next window to open when no window lists its group, which can bring it back", async () => {
    const { getKeptState, getWindowKeptState, nameAppWindow, putOnClosedList } =
      await launchServing();
    const add = agentCloseOnList(
      state,
      { group: "group:z", keeps: true },
      TabIdSchema.parse("agent"),
    );
    putOnClosedList("group:z", add ?? ((model) => model));
    expect(closedIds(getWindowKeptState("open", APP_TABS_KEY))).toEqual([]);
    expect(getKeptState("layout", "closes-waiting.v2")).toHaveLength(1);

    nameAppWindow(2, "next");
    const load = { returnValue: undefined as unknown, sender: { id: 2 } };
    handlers.get("kept-state:load")?.(load);
    expect(getKeptState("layout", "closes-waiting.v2")).toBeUndefined();
    // The window loads it with its tabs, and Undo has it to bring back.
    const loaded = z
      .object({ window: z.object({ [APP_TABS_KEY]: TabsModelSchema }) })
      .parse(load.returnValue).window[APP_TABS_KEY];
    const [entry] = loaded.recentlyClosed;
    expect(entry?.id).toBe("agent");
    expect(closedTabsOf(entry ?? {}).map((tab) => tab.id)).toEqual(["z1"]);
    // Its tabs start from one at the inbox, as a window with none draws them.
    expect(
      reopenClosed(loaded, { id: TabIdSchema.parse("back") }).tabs,
    ).toMatchObject([
      { pathname: "/chats" },
      { id: "back", pathname: groupHref("group:z") },
    ]);
  });

  it("keeps waiting while a spare window loads, for a window of the person's", async () => {
    const { getKeptState, nameAppWindow, putOnClosedList } =
      await launchServing();
    const { noteSpareAppWindow } =
      await import("@/electron-main/windows/app-window-ids");
    const add = agentCloseOnList(
      state,
      { group: "group:z", keeps: true },
      TabIdSchema.parse("agent"),
    );
    putOnClosedList("group:z", add ?? ((model) => model));
    nameAppWindow(2, "spare");
    noteSpareAppWindow("spare", true);
    handlers.get("kept-state:load")?.({ sender: { id: 2 } });
    expect(getKeptState("layout", "closes-waiting.v2")).toHaveLength(1);
  });
});
