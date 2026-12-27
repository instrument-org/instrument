import {
  type BrowserTargetId,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import {
  clearSessionStorage,
  createKeptSessionStorage,
  putBackScript,
  readSavedSessionStorage,
  restoreWithSessionStorage,
  SAVED_SESSION_STORAGE_MOST,
  savedSessionStorageText,
  sessionStorageToKeep,
  TAB_SESSION_STORAGE_MOST,
  type TabSessionStorage,
} from "./tab-session-storage";

// Key files as a development run writes them, plain.
vi.mock("@electron-toolkit/utils", () => ({ is: { dev: true } }));
vi.mock("electron", () => ({ default: {}, safeStorage: {} }));
vi.mock("./log", () => ({ log: { error: vi.fn(), warn: vi.fn() } }));

afterEach(() => {
  vi.useRealTimers();
});

const A = "https://a.example";
const B = "https://b.example";

it("keeps each web origin once, the first ones that fit, whole", () => {
  const big = "x".repeat(TAB_SESSION_STORAGE_MOST - 10);
  expect(
    sessionStorageToKeep([
      { items: [["k", big]], origin: A },
      { items: [["other", "x".repeat(20)]], origin: B },
      { items: [["late", "1"]], origin: A },
      { items: [["file", "1"]], origin: "null" },
      { items: [], origin: "https://empty.example" },
      { items: [["small", "1"]], origin: "https://c.example" },
    ])?.map(({ items, origin }) => [origin, items.map(([key]) => key)]),
  ).toEqual([
    [A, ["k"]],
    ["https://c.example", ["small"]],
  ]);
  expect(sessionStorageToKeep([{ items: [], origin: A }])).toBeNull();
});

/** What `source` puts in a new document at `origin` whose storage has `present`. */
function runInPage(
  source: string,
  origin: string,
  present: [string, string][] = [],
) {
  const stored = new Map(present);
  // oxlint-disable-next-line typescript/no-implied-eval -- the page's script, run against a page of the test's
  new Function("window", "location", source)(
    {
      sessionStorage: {
        get length() {
          return stored.size;
        },
        setItem: (key: string, value: string) => stored.set(key, value),
      },
    },
    { origin },
  );
  return [...stored];
}

it("puts an origin's items back only in its own documents, and only into an empty storage", () => {
  const source = putBackScript([
    { items: [["token", "a"]], origin: A },
    { items: [["step", "2"]], origin: B },
  ]);
  expect(runInPage(source, A)).toEqual([["token", "a"]]);
  expect(runInPage(source, B)).toEqual([["step", "2"]]);
  expect(runInPage(source, "https://c.example")).toEqual([]);
  expect(runInPage(source, A, [["own", "1"]])).toEqual([["own", "1"]]);
});

const STORAGE: TabSessionStorage = [{ items: [["token", "a"]], origin: A }];

it("gives the page its script before its history, and takes it out once the page has loaded", async () => {
  const calls: string[] = [];
  await restoreWithSessionStorage({
    restore: () => {
      calls.push("restore");
      return Promise.resolve();
    },
    send: (method) => {
      calls.push(method);
      return Promise.resolve({ identifier: "7" });
    },
    storage: STORAGE,
  });
  expect(calls).toEqual([
    "Page.enable",
    "Page.addScriptToEvaluateOnNewDocument",
    "restore",
    "Page.removeScriptToEvaluateOnNewDocument",
  ]);
});

it("brings the page back without its storage when the debugger does not answer, and takes out a script added late", async () => {
  vi.useFakeTimers();
  let answer: (value: unknown) => void = () => {};
  const sent: string[] = [];
  const restore = vi.fn(() => Promise.resolve());
  const done = restoreWithSessionStorage({
    restore,
    send: (method) => {
      sent.push(method);
      return method === "Page.enable"
        ? Promise.resolve({})
        : method === "Page.addScriptToEvaluateOnNewDocument"
          ? new Promise((resolve) => {
              answer = resolve;
            })
          : Promise.resolve({});
    },
    storage: STORAGE,
  });
  await vi.advanceTimersByTimeAsync(1000);
  await done;
  expect(restore).toHaveBeenCalledOnce();
  expect(sent).not.toContain("Page.removeScriptToEvaluateOnNewDocument");

  answer({ identifier: "9" });
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toContain("Page.removeScriptToEvaluateOnNewDocument");
});

it("saves the tabs that fit, in order, and reads back each that reads", () => {
  const near = (size: number): TabSessionStorage => [
    { items: [["k", "x".repeat(size - 1)]], origin: A },
  ];
  const fullTabs = Math.floor(
    SAVED_SESSION_STORAGE_MOST / (TAB_SESSION_STORAGE_MOST - 10),
  );
  const tabs = Array.from(
    { length: fullTabs + 2 },
    (_, at): [BrowserTargetId, TabSessionStorage] => [
      browserTargetOf(StoreId.newTabId()),
      near(at === fullTabs + 1 ? 5 : TAB_SESSION_STORAGE_MOST - 10),
    ],
  );
  const value = JSON.parse(savedSessionStorageText(tabs)) as {
    "tabs.v1": unknown[];
  };
  value["tabs.v1"].push({ origins: "not a list", targetId: tabs[0]?.[0] });
  const ids = tabs.map(([id]) => id);
  expect(
    readSavedSessionStorage(JSON.stringify(value)).map(([id]) => id),
  ).toEqual([...ids.slice(0, fullTabs), ids[fullTabs + 1]]);
});

it("writes for the next launch what is kept of the tabs given, and removes the file once there are none", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tab-session-storage-"));
  const file = path.join(dir, "browser", "tab-session-storage.json");
  const [kept, closed] = [1, 2].map(() =>
    browserTargetOf(StoreId.newTabId()),
  ) as [BrowserTargetId, BrowserTargetId];
  const before = createKeptSessionStorage(() => file);
  before.keep(kept, STORAGE);
  before.keep(closed, STORAGE);
  await before.writeNow([kept]);

  const after = createKeptSessionStorage(() => file);
  after.readSaved();
  expect([after.get(kept), after.get(closed)]).toEqual([STORAGE, null]);

  await after.writeNow([]);
  expect(fs.existsSync(file)).toBe(false);
});

it("keeps a file that would not read while there is nothing to save, until a site's data is deleted", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tab-session-storage-"));
  const file = path.join(dir, "tab-session-storage.json");
  fs.writeFileSync(file, "unreadable today");
  const kept = createKeptSessionStorage(() => file);
  kept.readSaved();
  await kept.writeNow([]);
  expect(fs.readFileSync(file, "utf8")).toBe("unreadable today");

  kept.forgetOrigins((origin) => origin === A);
  expect(fs.existsSync(file)).toBe(false);
});

it("forgets one site's origins from every tab, and a tab left with none", () => {
  const [both, onlyA] = [1, 2].map(() =>
    browserTargetOf(StoreId.newTabId()),
  ) as [BrowserTargetId, BrowserTargetId];
  const kept = createKeptSessionStorage(() => "unused");
  kept.keep(both, [
    { items: [["token", "a"]], origin: A },
    { items: [["token", "b"]], origin: B },
  ]);
  kept.keep(onlyA, [{ items: [["token", "a"]], origin: A }]);

  kept.forgetOrigins((origin) => origin === A);

  expect([kept.get(both), kept.get(onlyA)]).toEqual([
    [{ items: [["token", "b"]], origin: B }],
    null,
  ]);
});

it("forgets one site's origins from the file alone, adding nothing to it", async () => {
  const [both, onlyA, live] = [1, 2, 3].map(() =>
    browserTargetOf(StoreId.newTabId()),
  ) as [BrowserTargetId, BrowserTargetId, BrowserTargetId];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tab-session-storage-"));
  const file = path.join(dir, "saved.json");
  const [ofA, ofB] = [A, B].map((origin): TabSessionStorage[number] => ({
    items: [["token", origin]],
    origin,
  })) as [TabSessionStorage[number], TabSessionStorage[number]];
  fs.writeFileSync(
    file,
    savedSessionStorageText([
      [both, [ofA, ofB]],
      [onlyA, [ofA]],
    ]),
  );
  const kept = createKeptSessionStorage(() => file);
  kept.readSaved();
  kept.keep(live, [ofB]);

  kept.forgetOrigins((origin) => origin === A);
  await kept.rewriteSaved();
  const left = () => readSavedSessionStorage(fs.readFileSync(file, "utf8"));
  expect(left()).toEqual([[both, [ofB]]]);

  await kept.writeNow(undefined);
  expect(left()).toEqual([[both, [ofB]]]);

  kept.forgetOrigins(() => true);
  await kept.rewriteSaved();
  expect(fs.existsSync(file)).toBe(false);
  fs.rmSync(dir, { force: true, recursive: true });
});

it("empties sessionStorage only in the live frames of the origins forgotten", async () => {
  const frame = (origin: string) => ({
    executeJavaScript: vi.fn(() => Promise.resolve()),
    origin,
  });
  const [main, other, local] = [A, B, "file://"].map(frame) as [
    ReturnType<typeof frame>,
    ReturnType<typeof frame>,
    ReturnType<typeof frame>,
  ];
  // A guest stand-in with only the frames the clear reads.
  const guest = {
    mainFrame: { ...main, framesInSubtree: [other, local] },
  } as unknown as Parameters<typeof clearSessionStorage>[0];

  await clearSessionStorage(guest, (origin) => origin !== B);

  expect(main.executeJavaScript).toHaveBeenCalledOnce();
  expect(other.executeJavaScript).not.toHaveBeenCalled();
  expect(local.executeJavaScript).not.toHaveBeenCalled();
});
