import { newDeviceId } from "@instrument-org/workspace/device";
import {
  openSyncedStore,
  type SyncedStore,
} from "@instrument-org/workspace/synced-stores";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  GETTING_STARTED_KEY,
  gettingStartedMade,
  isGettingStartedMade,
  isOwedHere,
  recordGettingStartedMade,
  recordShownHere,
} from "./made-once";

let dir = "";
const opened: SyncedStore[] = [];

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "onboarding-")));
});

afterEach(() => {
  for (const store of opened.splice(0)) {
    store.close();
  }
  fs.rmSync(dir, { force: true, recursive: true });
});

async function storeOf(device = newDeviceId()) {
  const store = await openSyncedStore({
    device,
    devicesDir: path.join(dir, "devices"),
    domain: "onboarding",
    watch: false,
  });
  opened.push(store);
  return store;
}

describe("the record that Getting started was made", () => {
  it("is read by another computer on the workspace", async () => {
    const device = newDeviceId();
    const here = await storeOf(device);
    expect(isGettingStartedMade(here)).toBe(false);
    await recordGettingStartedMade(
      here,
      { drafts: ["draft-1"], project: "prj_GETTING" },
      device,
    );

    const there = await storeOf();
    expect(isGettingStartedMade(there)).toBe(true);
    expect(gettingStartedMade(there)).toEqual({
      drafts: ["draft-1"],
      project: "prj_GETTING",
    });
  });

  it("is owed once on each computer using the workspace when it was made, and on no later one", async () => {
    const maker = newDeviceId();
    const other = newDeviceId();
    const later = newDeviceId();
    await recordGettingStartedMade(
      await storeOf(maker),
      {
        computers: [maker, other],
        drafts: ["draft-1"],
        project: "prj_GETTING",
      },
      maker,
    );

    const otherStore = await storeOf(other);
    expect(isOwedHere(otherStore, maker)).toBe(false);
    expect(isOwedHere(otherStore, later)).toBe(false);
    expect(isOwedHere(otherStore, other)).toBe(true);
    await recordShownHere(otherStore, other);
    expect(isOwedHere(otherStore, other)).toBe(false);
    expect(isOwedHere(await storeOf(), other)).toBe(false);
  });

  it("still says made where a newer build wrote a value this one cannot read", async () => {
    const newer = await storeOf();
    await newer.apply([
      { key: GETTING_STARTED_KEY, t: "set", value: { version: 2 } },
    ]);

    const here = await storeOf();
    expect(gettingStartedMade(here)).toBeUndefined();
    expect(isGettingStartedMade(here)).toBe(true);
  });
});
