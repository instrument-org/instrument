import { pathAfterMoves } from "@/shared/window/host-path";
import { newDeviceId } from "@instrument-org/workspace/device";
import {
  openSyncedStore,
  type SyncedStore,
} from "@instrument-org/workspace/synced-stores";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import {
  addressHere,
  createOutsideLinkStore,
  keptAddressOf,
  type LinkPlaces,
} from "./outside-link-store";

const HERE = { home: "/Users/sam", workspace: "/Users/sam/Instrument" };
const THERE = {
  home: "/Users/other-mac-user",
  workspace: "/Users/other-mac-user/Documents/Instrument",
};

let dir = "";
const opened: SyncedStore[] = [];

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "links-")));
});

afterEach(() => {
  for (const store of opened.splice(0)) {
    store.close();
  }
  fs.rmSync(dir, { force: true, recursive: true });
});

/** A computer's list, over the devices folder every computer of a test shares. */
async function listOn(places: LinkPlaces, now = () => 1000) {
  const store = await openSyncedStore({
    device: newDeviceId(),
    devicesDir: path.join(dir, "devices"),
    domain: "outsidelinks",
    watch: false,
  });
  opened.push(store);
  return {
    links: createOutsideLinkStore({
      now,
      onChange: () => undefined,
      places,
      store,
    }),
    store,
  };
}

it.each([
  ["in the Instrument folder", "file:///Users/sam/Instrument/Files/a%20b.html"],
  ["in the home folder", "file:///Users/sam/notes/plan.html"],
  ["a folder", "file:///Users/sam/notes/"],
  ["the home folder itself", "file:///Users/sam/"],
  ["on a disk", "file:///Volumes/Disk/plan.html"],
  ["on the web", "https://example.com/a?b=c"],
])("comes back to the address it was kept from: %s", (_what, url) => {
  expect(addressHere(keptAddressOf(url, HERE), HERE)).toBe(url);
});

it("keeps one entry for a file two computers open under different home folders", async () => {
  const here = await listOn(HERE, () => 1000);
  await here.links.add([
    { url: "file:///Users/sam/Instrument/Files/plan.html" },
    { url: "file:///Users/sam/notes/bread.md" },
  ]);
  const there = await listOn(THERE, () => 2000);
  expect(there.links.list().map(({ url }) => url)).toEqual([
    "file:///Users/other-mac-user/Documents/Instrument/Files/plan.html",
    "file:///Users/other-mac-user/notes/bread.md",
  ]);
  await there.links.add([
    { url: "file:///Users/other-mac-user/notes/bread.md" },
  ]);
  await here.store.look();
  expect(here.links.list().map(({ url }) => url)).toEqual([
    "file:///Users/sam/notes/bread.md",
    "file:///Users/sam/Instrument/Files/plan.html",
  ]);
});

it("moves one opened again to the top, under the topic it had unless the link names one", async () => {
  let at = 1000;
  const { links } = await listOn(HERE, () => (at += 1000));
  await links.add([{ url: "https://example.com/a" }], "Bread");
  await links.add([{ url: "https://example.com/b" }], "Bread");
  await links.add([{ url: "https://example.com/a" }]);
  expect(links.list().map(({ topic, url }) => [url, topic])).toEqual([
    ["https://example.com/a", "Bread"],
    ["https://example.com/b", "Bread"],
  ]);
  await links.add([{ url: "https://example.com/b" }], "Ovens");
  expect(links.list()[0]).toMatchObject({ topic: "Ovens" });
});

it("opens a hosted page's copy as a page only until a link names its path", async () => {
  const { links } = await listOn(HERE);
  const url = "file:///Users/sam/Downloads/Weekly.html";
  await links.add([{ hosted: true, url }]);
  expect(links.list()[0]).toMatchObject({ hosted: true });
  await links.add([{ url }]);
  expect(links.list()[0]).not.toHaveProperty("hosted");
});

it("keeps a later build's fields when a link is opened again", async () => {
  const { links, store } = await listOn(HERE);
  await links.add([{ url: "https://example.com/a" }]);
  const [key = ""] = store.entries().keys();
  await store.apply([
    { key, t: "set", value: { ...(store.get(key) as object), color: "red" } },
  ]);
  await links.add([{ url: "https://example.com/a" }]);
  expect(store.get(key)).toMatchObject({ color: "red" });
});

it("follows a folder that moved, and leaves the rest and their places", async () => {
  const { links } = await listOn(HERE);
  await links.add([
    { url: "file:///Users/sam/Garden/" },
    { url: "file:///Users/sam/Garden/beds.html" },
    { url: "file:///Users/sam/Gardens.html" },
  ]);
  await links.move(
    pathAfterMoves([{ from: "/Users/sam/Garden", to: "/Users/sam/Yard" }]),
  );
  expect(links.list().map(({ url }) => url)).toEqual([
    "file:///Users/sam/Yard/",
    "file:///Users/sam/Yard/beds.html",
    "file:///Users/sam/Gardens.html",
  ]);
});

it("takes one off the list on every computer", async () => {
  const here = await listOn(HERE);
  await here.links.add([{ url: "https://example.com/a" }]);
  const there = await listOn(THERE);
  await there.links.remove(there.links.list()[0]?.id ?? "");
  await here.store.look();
  expect(here.links.list()).toEqual([]);
});

it("keeps both of two files that traded names", async () => {
  const { links } = await listOn(HERE);
  await links.add([{ url: "file:///Users/sam/a.html" }], "First");
  await links.add([{ url: "file:///Users/sam/b.html" }], "Second");
  await links.move(
    pathAfterMoves([
      { from: "/Users/sam/a.html", to: "/Users/sam/b.html" },
      { from: "/Users/sam/b.html", to: "/Users/sam/a.html" },
    ]),
  );
  expect(
    Object.fromEntries(links.list().map(({ topic, url }) => [topic, url])),
  ).toEqual({
    First: "file:///Users/sam/b.html",
    Second: "file:///Users/sam/a.html",
  });
});

it("clears what was opened since a time, and puts it back but for one opened again", async () => {
  let at = 0;
  const { links } = await listOn(HERE, () => (at += 1000));
  for (const name of ["a", "b", "c"]) {
    await links.add([{ url: `https://example.com/${name}` }], "Bread");
  }
  const shown = () => links.list().map((link) => [link.url.slice(-1), link.at]);
  const undo = await links.clear(2000);
  expect(shown()).toEqual([["a", 1000]]);
  await links.add([{ url: "https://example.com/b" }]);
  await undo();
  expect(shown()).toEqual([
    ["b", 4000],
    ["c", 3000],
    ["a", 1000],
  ]);
  await links.clear();
  expect(shown()).toEqual([]);
});
