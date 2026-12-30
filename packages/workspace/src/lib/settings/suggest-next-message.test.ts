import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import fs from "node:fs";
import path from "node:path";
import { withResolvers } from "radashi";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { publisher } from "../../rpc/publisher";
import { spyOnReports } from "../../test/helpers/report-spy";
import { withTempDir } from "../../test/helpers/temp-dir";
import { type DeviceId } from "../records/device-id";
import { DEVICE_A, DEVICE_B } from "../records/test-records";
import {
  openSyncedStore,
  type SyncedStore,
  SyncedStoreBehindError,
} from "../synced-store/synced-store";
import { writesSettled } from "../writes-under-way";
import { saveSetting } from "./settings-store";
import {
  loadSuggestNextMessage,
  setSuggestsNextMessage,
  suggestsNextMessage,
} from "./suggest-next-message";

const NAME = "suggest-next-message";
const dir = withTempDir("suggest-next-message");

/** The store this computer has, or why it has none, and how its wait for the other computers' files ends. */
const here = vi.hoisted(() => ({
  arrive: undefined as (() => Promise<void>) | undefined,
  store: (): Promise<unknown> => Promise.reject(new Error("no store yet")),
}));
vi.mock(import("./settings-store"), async (importOriginal) => ({
  ...(await importOriginal()),
  settingsStore: () => here.store() as Promise<SyncedStore>,
}));

const opened: SyncedStore[] = [];
async function open(device: DeviceId) {
  const store = await openSyncedStore({
    device,
    devicesDir: path.join(dir.path, "devices"),
    domain: "settings",
    watch: false,
  });
  opened.push(store);
  return store;
}

/** This computer's store, whose wait for the others' files is `arrive`'s. */
async function openHere(
  change: (store: SyncedStore) => Partial<SyncedStore> = () => ({}),
) {
  const store = await open(DEVICE_A);
  const seen = {
    ...store,
    caughtUp: () => here.arrive?.() ?? store.caughtUp(),
    ...change(store),
  };
  here.store = () => Promise.resolve(seen);
  return seen;
}

const machineFile = (entry: "agentState" | "preferences") =>
  path.join(dir.path, WORKSPACE_MACHINE_ENTRIES[entry]);
const write = (entry: "agentState" | "preferences", text: string) => {
  fs.writeFileSync(machineFile(entry), text);
};
const kept = () =>
  fs.existsSync(machineFile("agentState"))
    ? (JSON.parse(fs.readFileSync(machineFile("agentState"), "utf8")) as object)
    : undefined;
/** The lines this computer wrote to the store. */
const lines = () => {
  const file = path.join(dir.path, "devices", DEVICE_A, "settings.jsonl");
  return fs.existsSync(file)
    ? fs
        .readFileSync(file, "utf8")
        .trim()
        .split("\n")
        .map((line) => {
          const { at, value } = JSON.parse(line) as {
            at: string;
            value: unknown;
          };
          return { at, value };
        })
    : [];
};

/** The setting as a run of the host loads it, the one before stopped. */
const launch = () => loadSuggestNextMessage(dir.path);

const behind = () => Promise.reject(new SyncedStoreBehindError());
const EPOCH = "1970-01-01T00:00:00.000Z";

let heard: number;
let stopHearing: AbortController;
beforeEach(() => {
  here.arrive = undefined;
  heard = 0;
  stopHearing = new AbortController();
  const said = publisher.subscribe("setting.changed", {
    signal: stopHearing.signal,
  });
  void (async () => {
    for await (const _ of said) {
      heard += 1;
    }
  })().catch(() => undefined);
});
afterEach(async () => {
  vi.useRealTimers();
  stopHearing.abort();
  (await launch()).stop();
  await writesSettled();
  for (const store of opened.splice(0)) {
    store.close();
  }
});

describe("whether a chat suggests the next message", () => {
  it("is on where nobody chose, once every computer's file is read", async () => {
    await openHere();
    const setting = await launch();
    expect(suggestsNextMessage()).toBe(false);

    await setting.settle();
    expect(suggestsNextMessage()).toBe(true);
    await writesSettled();
    expect(kept()).toEqual({ suggestNextMessage: true });
    await vi.waitFor(() => expect(heard).toBe(1));
    expect(lines()).toEqual([]);
  });

  it("follows the newest choice on any computer, and is what it was at the next launch", async () => {
    const store = await openHere();
    const there = await open(DEVICE_B);
    const setting = await launch();
    await setting.settle();

    await saveSetting(there, NAME, { on: false });
    await store.look();
    expect(suggestsNextMessage()).toBe(false);
    await writesSettled();
    expect(kept()).toEqual({ suggestNextMessage: false });

    await launch();
    expect(suggestsNextMessage()).toBe(false);

    await setSuggestsNextMessage(true);
    await there.look();
    expect(suggestsNextMessage()).toBe(true);
    expect(there.get(NAME)).toEqual({ on: true });
  });

  it("stays off while the file that may say otherwise is on its way, and after the wait for it", async () => {
    write("agentState", '{"suggestNextMessage":false}');
    const store = await openHere();
    here.arrive = behind;
    const setting = await launch();
    expect(suggestsNextMessage()).toBe(false);
    await setting.settle();
    expect(suggestsNextMessage()).toBe(false);

    const there = await open(DEVICE_B);
    await saveSetting(there, NAME, { on: true });
    await store.look();
    expect(suggestsNextMessage()).toBe(true);
  });

  it("on a new computer is off for the wait, then on, then off once another computer's file says so", async () => {
    const store = await openHere();
    const asked = withResolvers<void>();
    const wait = withResolvers<never>();
    here.arrive = () => {
      asked.resolve();
      return wait.promise;
    };
    const setting = await launch();
    const settled = setting.settle();
    await asked.promise;
    expect(suggestsNextMessage()).toBe(false);

    wait.reject(new SyncedStoreBehindError());
    await settled;
    expect(suggestsNextMessage()).toBe(true);
    // Nobody said so yet, so the next launch waits again.
    expect(kept()).toBeUndefined();

    const there = await open(DEVICE_B);
    await saveSetting(there, NAME, { on: false });
    await store.look();
    expect(suggestsNextMessage()).toBe(false);
  });

  it("leaves a value it cannot read in place, and goes by what it last knew", async () => {
    write("agentState", '{"suggestNextMessage":false}');
    const there = await open(DEVICE_B);
    await there.apply([{ key: NAME, t: "set", value: { mode: "quiet" } }]);
    await openHere();
    await (await launch()).settle();
    expect(suggestsNextMessage()).toBe(false);
    expect(lines()).toEqual([]);
    expect(kept()).toEqual({ suggestNextMessage: false });
  });
});

describe("the choice this computer alone had", () => {
  it("is known before the store is, and an off goes into the store under any choice made there", async () => {
    write("preferences", '{"suggestNextMessage":false,"theme":"dark"}');
    const store = await openHere();
    const setting = await launch();
    expect(suggestsNextMessage()).toBe(false);
    await setting.settle();
    expect(lines()).toEqual([{ at: EPOCH, value: { on: false } }]);
    await writesSettled();
    expect(kept()).toEqual({ suggestNextMessage: false });

    const there = await open(DEVICE_B);
    await saveSetting(there, NAME, { on: true });
    await store.look();
    expect(suggestsNextMessage()).toBe(true);
    await (await launch()).settle();
    expect(suggestsNextMessage()).toBe(true);
    expect(lines()).toHaveLength(1);
  });

  it("is only what it last knew where it is on, which is that file's default too", async () => {
    write("preferences", '{"suggestNextMessage":true}');
    await openHere();
    here.arrive = behind;
    const setting = await launch();
    expect(suggestsNextMessage()).toBe(true);
    await setting.settle();
    expect(lines()).toEqual([]);
  });

  it("is written once where a crash came between the store's line and `agent-state.json`", async () => {
    write("preferences", '{"suggestNextMessage":false}');
    const store = await openHere();
    await saveSetting(store, NAME, { on: false }, { at: 0 });

    await (await launch()).settle();
    expect(lines()).toHaveLength(1);
    await writesSettled();
    expect(kept()).toEqual({ suggestNextMessage: false });
  });

  it("is not taken until its line reads back", async () => {
    const reports = spyOnReports();
    write("preferences", '{"suggestNextMessage":false}');
    await openHere(() => ({ apply: () => Promise.resolve() }));
    await (await launch()).settle();
    expect(reports).toHaveBeenCalledTimes(1);
    expect(kept()).toBeUndefined();

    await openHere();
    await (await launch()).settle();
    expect(lines()).toEqual([{ at: EPOCH, value: { on: false } }]);
  });
});

describe("a file here that cannot be read", () => {
  it("leaves the setting off rather than on where it is preferences.json, and is taken once it can be", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const reports = spyOnReports();
    write("preferences", '{"suggestNextMessage":fal');
    await openHere();
    const setting = await launch();
    await setting.settle();
    expect(suggestsNextMessage()).toBe(false);
    expect(reports).toHaveBeenCalledTimes(1);
    expect(kept()).toBeUndefined();

    write("preferences", '{"suggestNextMessage":false}');
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    await vi.waitFor(() => {
      expect(lines()).toEqual([{ at: EPOCH, value: { on: false } }]);
    });
  });

  it("is never written over where it is agent-state.json, and the person's choice is still saved", async () => {
    const reports = spyOnReports();
    const damaged = '{"suggestNextMessage":fal';
    write("agentState", damaged);
    write("preferences", '{"suggestNextMessage":true}');
    await openHere();
    await (await launch()).settle();
    expect(suggestsNextMessage()).toBe(false);
    expect(reports).toHaveBeenCalledTimes(1);

    await setSuggestsNextMessage(true);
    expect(suggestsNextMessage()).toBe(true);
    await writesSettled();
    expect(reports).toHaveBeenCalledTimes(2);
    expect(fs.readFileSync(machineFile("agentState"), "utf8")).toBe(damaged);
    expect(lines()).toMatchObject([{ value: { on: true } }]);
  });
});

it("goes by what it last knew while the store cannot open, refuses a change, and opens it later", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const reports = spyOnReports();
  write("agentState", '{"suggestNextMessage":false}');
  here.store = () => Promise.reject(new Error("the store cannot open"));
  const setting = await launch();
  await setting.settle();
  expect(reports).toHaveBeenCalledTimes(1);
  await expect(setSuggestsNextMessage(true)).rejects.toThrow("cannot open");
  expect(suggestsNextMessage()).toBe(false);
  expect(kept()).toEqual({ suggestNextMessage: false });

  const there = await open(DEVICE_B);
  await saveSetting(there, NAME, { on: true });
  await openHere();
  await vi.advanceTimersByTimeAsync(60_000);
  vi.useRealTimers();
  await vi.waitFor(() => expect(suggestsNextMessage()).toBe(true));
});
