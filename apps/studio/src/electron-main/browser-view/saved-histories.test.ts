import {
  type BrowserTargetId,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/schemas";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import {
  createSavedHistories,
  historyToSave,
  PAGE_STATE_MOST,
  readSavedHistories,
  type SavedHistory,
  SAVED_PAGES_MOST,
  savedHistoriesText,
  TAB_PAGE_STATE_MOST,
  WRITES_APART_MS,
} from "./saved-histories";

const page = (url: string, pageState?: string) => ({
  title: url,
  url,
  ...(pageState === undefined ? {} : { pageState }),
});

const urlsOf = (history: ReturnType<typeof historyToSave>) =>
  history && {
    index: history.index,
    url: history.url,
    urls: history.entries.map(({ url }) => url),
  };

afterEach(() => {
  vi.useRealTimers();
});

it.each([
  {
    entries: ["about:blank", "https://a/", "https://b/"],
    index: 2,
    want: { index: 1, url: "https://b/", urls: ["https://a/", "https://b/"] },
  },
  {
    entries: ["https://a/", "chrome://gpu/", "file:///x.html", "https://c/"],
    index: 2,
    want: {
      index: 1,
      url: "file:///x.html",
      urls: ["https://a/", "file:///x.html", "https://c/"],
    },
  },
  { entries: ["https://a/", "view-source:https://a/"], index: 1, want: null },
  { entries: [], index: 0, want: null },
])(
  "keeps the pages that can come back, from $entries at $index",
  ({ entries, index, want }) => {
    expect(
      urlsOf(
        historyToSave(
          entries.map((url) => page(url)),
          index,
        ),
      ),
    ).toEqual(want);
  },
);

it("keeps the pages nearest the current one, more behind where fewer are ahead", () => {
  const entries = Array.from({ length: 120 }, (_, i) =>
    page(`https://a/${i.toString()}`),
  );
  const middle = historyToSave(entries, 60);
  expect(middle?.entries).toHaveLength(SAVED_PAGES_MOST);
  expect(middle?.entries[0]?.url).toBe("https://a/35");
  expect(middle?.entries[middle.index]?.url).toBe("https://a/60");

  const last = historyToSave(entries, 119);
  expect(last?.entries[0]?.url).toBe("https://a/70");
  expect(last?.index).toBe(SAVED_PAGES_MOST - 1);
});

it("keeps page state within its limits, the farthest pages losing theirs first", () => {
  const big = "x".repeat(PAGE_STATE_MOST + 1);
  const share = "y".repeat(PAGE_STATE_MOST);
  const count = TAB_PAGE_STATE_MOST / PAGE_STATE_MOST + 2;
  const entries = Array.from({ length: count }, (_, i) =>
    page(`https://a/${i.toString()}`, share),
  );
  entries[0] = page("https://a/big", big);
  const kept = historyToSave(entries, count - 1);
  const withState = kept?.entries.flatMap((entry, i) =>
    entry.pageState === undefined ? [] : [i],
  );
  expect(withState).toEqual(
    Array.from(
      { length: TAB_PAGE_STATE_MOST / PAGE_STATE_MOST },
      (_, i) => count - TAB_PAGE_STATE_MOST / PAGE_STATE_MOST + i,
    ),
  );
});

it("reads back what it wrote, leaving out what does not read", () => {
  const a = browserTargetOf(StoreId.newTabId());
  const b = browserTargetOf(StoreId.newTabId());
  const history = historyToSave(
    [page("https://a/", "c3RhdGU="), page("https://b/")],
    0,
  );
  if (!history) {
    throw new Error("nothing kept");
  }
  const text = savedHistoriesText([
    [a, history],
    [b, history],
  ]);
  const value: unknown = JSON.parse(text);
  const list = (value as { "tabs.v1": unknown[] })["tabs.v1"];
  list.push({ entries: [], index: 0, targetId: b }, "nonsense");
  expect(readSavedHistories(JSON.stringify(value))).toEqual([
    [a, history],
    [b, history],
  ]);
  expect(readSavedHistories("not json")).toBeUndefined();
  expect(readSavedHistories('{"tabs.v0":[]}')).toBeUndefined();
});

it("writes once for a burst of pages, and at once for a quit", async () => {
  vi.useFakeTimers();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "saved-histories-"));
  const file = path.join(dir, "browser", "tab-histories.json");
  const saved = createSavedHistories({
    fileOf: () => file,
    keepsHistory: () => true,
  });
  const a = browserTargetOf(StoreId.newTabId());
  const history = historyToSave([page("https://a/")], 0);
  if (!history) {
    throw new Error("nothing kept");
  }
  const answer = vi.fn((): [BrowserTargetId, SavedHistory][] => [[a, history]]);
  saved.writeLater(answer);
  saved.writeLater(answer);
  await vi.advanceTimersByTimeAsync(1000);
  await vi.waitFor(() => {
    expect(fs.existsSync(file)).toBe(true);
  });
  expect(answer).toHaveBeenCalledTimes(1);
  expect(saved.read()).toEqual([[a, history]]);

  saved.writeLater(answer);
  saved.writeNow([]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(saved.read()).toEqual([]);
  expect(fs.readdirSync(path.dirname(file))).toEqual(["tab-histories.json"]);
  fs.rmSync(dir, { force: true, recursive: true });
});

it("writes once in a while for a page that keeps changing its address", async () => {
  vi.useFakeTimers();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "saved-histories-"));
  const saved = createSavedHistories({
    fileOf: () => path.join(dir, "histories.json"),
    keepsHistory: () => true,
  });
  const answer = vi.fn((): [BrowserTargetId, SavedHistory][] => []);
  for (let i = 0; i < 50; i += 1) {
    saved.writeLater(answer);
    await vi.advanceTimersByTimeAsync(1200);
  }
  // A minute of it: the first change a beat after it, then one write each half minute.
  await vi.waitFor(() => {
    expect(answer).toHaveBeenCalledTimes(2);
  });
  await vi.advanceTimersByTimeAsync(WRITES_APART_MS);
  await vi.waitFor(() => {
    expect(answer).toHaveBeenCalledTimes(3);
  });
  vi.useRealTimers();
  await vi.waitFor(() => {
    expect(fs.readdirSync(dir)).toEqual(["histories.json"]);
  });
  fs.rmSync(dir, { force: true, recursive: true });
});

it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "never writes over a file it could not read",
  async () => {
    vi.useFakeTimers();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "saved-histories-"));
    const file = path.join(dir, "tab-histories.json");
    const a = browserTargetOf(StoreId.newTabId());
    const history = historyToSave([page("https://a/")], 0);
    if (!history) {
      throw new Error("nothing kept");
    }
    fs.writeFileSync(file, savedHistoriesText([[a, history]]));
    fs.chmodSync(file, 0o000);
    const saved = createSavedHistories({
      fileOf: () => file,
      keepsHistory: () => true,
    });

    expect(saved.read()).toEqual([]);
    saved.writeLater(() => []);
    await vi.advanceTimersByTimeAsync(1000);
    saved.writeNow([]);

    fs.chmodSync(file, 0o644);
    expect(saved.read()).toEqual([[a, history]]);
    fs.rmSync(dir, { force: true, recursive: true });
  },
);

it("copies a damaged file aside before the write a beat after a page settles", async () => {
  vi.useFakeTimers();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "saved-histories-"));
  const file = path.join(dir, "tab-histories.json");
  fs.writeFileSync(file, '{"tabs.v1":[{"entr');
  const saved = createSavedHistories({
    fileOf: () => file,
    keepsHistory: () => true,
  });
  saved.read();

  saved.writeLater(() => []);
  await vi.advanceTimersByTimeAsync(1000);
  await vi.waitFor(() => {
    expect(fs.readFileSync(file, "utf8")).toBe(savedHistoriesText([]));
  });

  const copies = fs.readdirSync(dir).filter((name) => /-\d+$/.test(name));
  expect(
    copies.map((name) => fs.readFileSync(path.join(dir, name), "utf8")),
  ).toEqual(['{"tabs.v1":[{"entr']);
  fs.rmSync(dir, { force: true, recursive: true });
});

it("copies a damaged file aside before writing over it, and removes the copies once no history is kept", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "saved-histories-"));
  const file = path.join(dir, "tab-histories.json");
  fs.writeFileSync(file, '{"tabs.v1":[{"entr');
  let keepsHistory = true;
  const saved = createSavedHistories({
    fileOf: () => file,
    keepsHistory: () => keepsHistory,
  });

  expect(saved.read()).toEqual([]);
  saved.writeNow([]);
  saved.writeNow([]);

  const copies = fs.readdirSync(dir).filter((name) => /-\d+$/.test(name));
  expect(
    copies.map((name) => fs.readFileSync(path.join(dir, name), "utf8")),
  ).toEqual(['{"tabs.v1":[{"entr']);

  keepsHistory = false;
  saved.writeNow([]);
  expect(fs.readdirSync(dir)).toEqual(["tab-histories.json"]);
  fs.rmSync(dir, { force: true, recursive: true });
});
