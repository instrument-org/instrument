import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEVICE_A, DEVICE_B } from "../records/test-records";
import { withTempDir } from "../../test/helpers/temp-dir";
import { readBytes } from "../workspace-files";
import {
  openSyncedStore,
  type SyncedStore,
  SyncedStoreBehindError,
} from "./synced-store";

vi.mock(import("../workspace-files"), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, readBytes: vi.fn(actual.readBytes) };
});

const dir = withTempDir("synced-store");
const T0 = Date.parse("2026-10-19T12:00:00.000Z");

const opened: SyncedStore[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const store of opened.splice(0)) {
    store.close();
  }
});

async function open(
  device = DEVICE_A,
  options: { now?: () => number; watch?: boolean } = {},
) {
  const store = await openSyncedStore({
    device,
    devicesDir: dir.path,
    domain: "bookmarks",
    now: options.now ?? (() => T0),
    settleMs: 10,
    watch: options.watch ?? false,
  });
  opened.push(store);
  return store;
}

describe("openSyncedStore", () => {
  it("appends this device's changes to its own file and reads them back", async () => {
    const store = await open();
    const heard: string[][] = [];
    store.subscribe((keys) => heard.push([...keys]));
    await store.apply([
      { key: "bookmark/a", t: "set", value: { title: "A" } },
      { key: "bookmark/b", t: "set", value: { title: "B" } },
    ]);
    await store.apply([{ key: "bookmark/a", t: "del" }]);
    expect(heard).toEqual([["bookmark/a", "bookmark/b"], ["bookmark/a"]]);
    expect(store.entries()).toEqual(new Map([["bookmark/b", { title: "B" }]]));
    expect(
      ["bookmark/a", "bookmark/b", "bookmark/none"].map((key) =>
        store.changedAt(key)?.toISOString(),
      ),
    ).toEqual([
      "2026-10-19T12:00:00.001Z",
      "2026-10-19T12:00:00.000Z",
      undefined,
    ]);
    expect(
      fs.readFileSync(path.join(dir.path, DEVICE_A, "bookmarks.jsonl"), "utf8"),
    ).toMatchInlineSnapshot(`
      "{"t":"set","seq":0,"at":"2026-10-19T12:00:00.000Z","device":"dev_AAAAAAAA","key":"bookmark/a","value":{"title":"A"}}
      {"t":"set","seq":1,"at":"2026-10-19T12:00:00.000Z","device":"dev_AAAAAAAA","key":"bookmark/b","value":{"title":"B"}}
      {"t":"del","seq":2,"at":"2026-10-19T12:00:00.001Z","device":"dev_AAAAAAAA","key":"bookmark/a"}
      "
    `);
    store.close();
    const again = await open();
    expect(again.entries()).toEqual(new Map([["bookmark/b", { title: "B" }]]));
    await again.apply([{ key: "bookmark/c", t: "set", value: { title: "C" } }]);
    expect(
      fs
        .readFileSync(path.join(dir.path, DEVICE_A, "bookmarks.jsonl"), "utf8")
        .split("\n")
        .at(-2),
    ).toContain('"seq":3');
  });

  it("takes in another device's file and its conflict copies on a look", async () => {
    const a = await open(DEVICE_A);
    const b = await open(DEVICE_B, { now: () => T0 + 1000 });
    await a.apply([
      { key: "bookmark/x", t: "set", value: { title: "From A" } },
    ]);
    const heard: string[][] = [];
    b.subscribe((keys) => heard.push([...keys]));
    await b.look();
    expect(b.get("bookmark/x")).toEqual({ title: "From A" });
    await b.apply([
      { key: "bookmark/x", t: "set", value: { title: "Renamed on B" } },
    ]);
    await a.look();
    expect(a.get("bookmark/x")).toEqual({ title: "Renamed on B" });
    // A copy of b's file a sync engine kept beside it folds as the same lines.
    fs.copyFileSync(
      path.join(dir.path, DEVICE_B, "bookmarks.jsonl"),
      path.join(dir.path, DEVICE_B, "bookmarks 2.jsonl"),
    );
    const listener = vi.fn();
    a.subscribe(listener);
    await a.look();
    expect(listener).not.toHaveBeenCalled();
    expect(heard).toEqual([["bookmark/x"], ["bookmark/x"]]);
  });

  it("reads another device's file without a synchronous read", async () => {
    const a = await open(DEVICE_A);
    await a.apply([
      { key: "bookmark/x", t: "set", value: { title: "From A" } },
    ]);
    const readSync = vi.spyOn(fs, "readFileSync");
    const b = await open(DEVICE_B);
    expect(b.get("bookmark/x")).toEqual({ title: "From A" });
    expect(readSync).not.toHaveBeenCalled();
  });

  it("reads another device's file again after a read of it failed", async () => {
    const a = await open(DEVICE_A);
    await a.apply([
      { key: "bookmark/x", t: "set", value: { title: "From A" } },
    ]);
    const aFile = path.join(dir.path, DEVICE_A, "bookmarks.jsonl");
    const actual =
      await vi.importActual<typeof import("../workspace-files")>(
        "../workspace-files",
      );
    let refused = false;
    vi.mocked(readBytes).mockImplementation(async (file) => {
      if (file === aFile && !refused) {
        refused = true;
        throw Object.assign(new Error("resource busy or locked"), {
          code: "EBUSY",
        });
      }
      return actual.readBytes(file);
    });
    const b = await open(DEVICE_B);
    expect(b.get("bookmark/x")).toBeUndefined();
    await b.look();
    expect(b.get("bookmark/x")).toEqual({ title: "From A" });
  });

  it("is caught up only once every other device's file is read", async () => {
    const other = await open(DEVICE_B);
    await other.apply([{ key: "bookmark/a", t: "set", value: 1 }]);
    const store = await open();
    await store.caughtUp();

    await other.apply([{ key: "bookmark/a", t: "set", value: 2 }]);
    vi.mocked(readBytes).mockRejectedValue(new Error("still downloading"));
    await expect(store.caughtUp()).rejects.toThrow(SyncedStoreBehindError);
    expect(store.get("bookmark/a")).toBe(1);

    vi.mocked(readBytes).mockReset();
    vi.mocked(readBytes).mockImplementation((file) =>
      fs.promises.readFile(file),
    );
    await store.caughtUp();
    expect(store.get("bookmark/a")).toBe(2);
  });

  // Windows has no mode that refuses a folder's listing.
  it.skipIf(process.platform === "win32")(
    "is not caught up while another device's folder cannot be listed",
    async () => {
      const other = await open(DEVICE_B);
      await other.apply([{ key: "bookmark/a", t: "set", value: 1 }]);
      const store = await open();
      await store.caughtUp();

      const otherFolder = path.join(
        dir.path,
        fs.readdirSync(dir.path).find((name) => name.includes(DEVICE_B)) ?? "",
      );
      await other.apply([{ key: "bookmark/a", t: "set", value: 2 }]);
      fs.chmodSync(otherFolder, 0o000);
      try {
        await expect(store.caughtUp()).rejects.toThrow(SyncedStoreBehindError);
      } finally {
        fs.chmodSync(otherFolder, 0o755);
      }
      await store.caughtUp();
      expect(store.get("bookmark/a")).toBe(2);
    },
  );

  it("runs exclusive work one at a time, in order, past one that failed", async () => {
    const store = await open();
    const steps: string[] = [];
    const run = (name: string, fails = false) =>
      store.exclusive(async () => {
        steps.push(`${name} starts`);
        await new Promise((resolve) => setTimeout(resolve, 5));
        steps.push(`${name} ends`);
        if (fails) {
          throw new Error(name);
        }
      });
    const results = await Promise.allSettled([run("a", true), run("b")]);
    expect(steps).toEqual(["a starts", "a ends", "b starts", "b ends"]);
    expect(results.map((result) => result.status)).toEqual([
      "rejected",
      "fulfilled",
    ]);
  });

  it("does not open over a file of its own it cannot read", async () => {
    vi.mocked(readBytes).mockRejectedValueOnce(new Error("held"));
    await expect(open()).rejects.toThrow("held");
  });

  it("leaves other files in the devices folder alone", async () => {
    fs.mkdirSync(path.join(dir.path, DEVICE_B, "activity"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(dir.path, DEVICE_B, "activity", "2026-10.jsonl"),
      "{}\n",
    );
    fs.writeFileSync(
      path.join(dir.path, DEVICE_B, "preferences.jsonl"),
      "{}\n",
    );
    fs.mkdirSync(path.join(dir.path, "not-a-device"));
    fs.writeFileSync(
      path.join(dir.path, "not-a-device", "bookmarks.jsonl"),
      "{}\n",
    );
    const store = await open();
    expect(store.entries()).toEqual(new Map());
  });

  it("hears another device's file grow without being asked to look", async () => {
    const b = await open(DEVICE_B, { watch: true });
    const listener = vi.fn();
    b.subscribe(listener);
    const a = await open(DEVICE_A);
    // A macOS watch goes on starting after it is set, and a change it misses
    // then is left to the next look, so A writes until B hears one. An event
    // can come a second or more late as well.
    let n = 0;
    await vi.waitFor(
      async () => {
        n += 1;
        await a.apply([{ key: "bookmark/x", t: "set", value: { n } }]);
        expect(listener).toHaveBeenCalledWith(new Set(["bookmark/x"]));
      },
      { interval: 250, timeout: 10_000 },
    );
    expect(b.get("bookmark/x")).toEqual({ n: expect.any(Number) });
  }, 15_000);
});
