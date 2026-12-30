import { type DeviceId, newDeviceId } from "@instrument-org/workspace/device";
import {
  openSyncedStore,
  type SyncedStore,
} from "@instrument-org/workspace/synced-stores";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  extensionsElsewhere,
  type InstalledExtension,
  writeInstalledExtensions,
} from "./synced-extensions";

const HERE = newDeviceId();
const THERE = newDeviceId();
const CLIPPER = "a".repeat(32);
const READER = "b".repeat(32);
const ICON = "data:image/png;base64,AAAA";

let dir = "";
const opened: SyncedStore[] = [];

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "extensions-")));
});

afterEach(() => {
  for (const store of opened.splice(0)) {
    store.close();
  }
  fs.rmSync(dir, { force: true, recursive: true });
});

async function storeOf(device: DeviceId) {
  const store = await openSyncedStore({
    device,
    devicesDir: path.join(dir, "devices"),
    domain: "extensions",
    watch: false,
  });
  opened.push(store);
  return store;
}

const named = (name: string): InstalledExtension => ({
  from: "chrome-web-store",
  icon: ICON,
  name,
});

/** Lists what a computer has, `lost` naming what went without being removed. */
async function has(
  store: SyncedStore,
  device: DeviceId,
  installed: Record<string, InstalledExtension | null>,
  lost: string[] = [],
) {
  await writeInstalledExtensions(store, device, {
    installed: new Map(Object.entries(installed)),
    isLost: (id) => lost.includes(id),
  });
}

/** The names offered on a computer that has `installed`, with every change read. */
async function offered(
  store: SyncedStore,
  device: DeviceId,
  installed: string[] = [],
) {
  await store.look();
  return extensionsElsewhere(store, device, (id) => installed.includes(id)).map(
    ({ name }) => name,
  );
}

describe("the synced list of extensions", () => {
  it("offers another computer's extensions, and none that is here", async () => {
    const here = await storeOf(HERE);
    const there = await storeOf(THERE);
    await has(there, THERE, {
      [CLIPPER]: named("Clipper"),
      [READER]: named("Reader"),
    });

    expect(await offered(here, HERE)).toEqual(["Clipper", "Reader"]);
    expect(await offered(here, HERE, [READER])).toEqual(["Clipper"]);
  });

  it("leaves an extension removed here on the other computers, and doesn't offer it back", async () => {
    const here = await storeOf(HERE);
    const there = await storeOf(THERE);
    const third = newDeviceId();
    await has(there, THERE, { [CLIPPER]: named("Clipper") });
    await has(here, HERE, { [CLIPPER]: named("Clipper") });
    await has(here, HERE, {});

    expect(await offered(here, HERE)).toEqual([]);
    expect(await offered(await storeOf(third), third)).toEqual(["Clipper"]);
  });

  it("still lists, and offers back, an extension lost some way other than its removal", async () => {
    const here = await storeOf(HERE);
    const there = await storeOf(THERE);
    await has(there, THERE, { [CLIPPER]: named("Clipper") });
    await has(here, HERE, {
      [CLIPPER]: named("Clipper"),
      [READER]: named("Reader"),
    });
    await has(here, HERE, {}, [CLIPPER, READER]);

    // Reader is on no other computer.
    expect(await offered(here, HERE)).toEqual(["Clipper"]);
  });

  it("leaves the key of an extension whose folder can't be read as it is", async () => {
    const here = await storeOf(HERE);
    await has(here, HERE, { [CLIPPER]: named("Clipper") });
    await has(here, HERE, { [CLIPPER]: null });

    const third = newDeviceId();
    expect(await offered(await storeOf(third), third)).toEqual(["Clipper"]);
  });

  it("reads an entry with fields this build doesn't know, and keeps them in its own", async () => {
    const here = await storeOf(HERE);
    const there = await storeOf(THERE);
    const key = `installed/${THERE}/${CLIPPER}`;
    await there.apply([
      { key, t: "set", value: { ...named("Clipper"), channel: "beta" } },
    ]);

    expect(await offered(here, HERE)).toEqual(["Clipper"]);
    await has(there, THERE, { [CLIPPER]: named("Clipper 2") });
    expect(there.get(key)).toEqual({ ...named("Clipper 2"), channel: "beta" });
  });

  it("passes over an entry it can't add, and an icon that isn't a picture's bytes", async () => {
    const here = await storeOf(HERE);
    const there = await storeOf(THERE);
    await there.apply([
      {
        key: `installed/${THERE}/${CLIPPER}`,
        t: "set",
        value: { ...named("Clipper"), from: "another-store" },
      },
      {
        key: `installed/${THERE}/${READER}`,
        t: "set",
        value: { ...named("Reader"), icon: "https://example.com/icon.png" },
      },
    ]);
    await here.look();

    expect(extensionsElsewhere(here, HERE, () => false)).toEqual([
      { icon: null, id: READER, name: "Reader" },
    ]);
  });
});
