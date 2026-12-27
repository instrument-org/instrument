import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  APP_TABS_KEY,
  TAB_GROUPS_KEY,
  WINDOW_TABS_KEY,
} from "@/shared/kept-state";
// Each launch imports this afresh. Its first load, the slow one, is made
// here, outside any test's time.
import "./closed-pictures";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "closed-pictures-"));
let dir = "";
const settings = vi.hoisted(() => ({
  history: true as boolean | "not read",
}));
/** The keys there are pictures of. */
const pictures = vi.hoisted(() => new Set<string>());

vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceWindowDir: () => dir,
}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  isHistoryOff: () => settings.history === false,
  keepsHistory: () => settings.history === true,
}));
vi.mock("electron", () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { on: () => undefined },
}));
vi.mock("./tab-pictures", () => ({
  forgetPictures: (keys: string[]) => {
    for (const key of keys) {
      pictures.delete(key);
    }
    return Promise.resolve();
  },
  keepOnlyPictures: (keys: string[]) => {
    for (const key of pictures) {
      if (!keys.includes(key)) {
        pictures.delete(key);
      }
    }
    return Promise.resolve();
  },
}));

const tab = (id: string, group: string) => ({
  group,
  href: "/settings",
  id,
  kind: "screen",
});
/** A closed whole group, as a window's closed list keeps it. */
const closedGroup = (name: string) => ({
  groupTabs: [tab(`${name}1`, name)],
  id: `closed-${name}`,
  pathname: "/",
});

/** The members of a kept tab file that hold one tab in a group or a surface. */
const holding = (id: string, member: string) => ({
  [`${WINDOW_TABS_KEY}/${member}`]: {
    focused: 0,
    sides: [{ tabs: [{ href: "/settings", id, kind: "screen" }], up: id }],
  },
});

/** A launch with each window's closed list on disk, and one tab open in a group. */
async function launch(windows: Record<string, object[]>) {
  vi.resetModules();
  fs.writeFileSync(
    path.join(dir, "groups.json"),
    JSON.stringify(holding("open", "o")),
  );
  fs.writeFileSync(
    path.join(dir, "windows", "up.json"),
    JSON.stringify({ [TAB_GROUPS_KEY]: ["o"] }),
  );
  for (const [id, recentlyClosed] of Object.entries(windows)) {
    fs.writeFileSync(
      path.join(dir, "windows", `${id}.json`),
      JSON.stringify({
        [APP_TABS_KEY]: { recentlyClosed, selectedId: null, tabs: [] },
      }),
    );
  }
  return import("./closed-pictures");
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(root, "each-"));
  fs.mkdirSync(path.join(dir, "windows"));
  settings.history = true;
  pictures.clear();
  for (const key of ["group:a", "tab:a1", "group:b", "tab:b1", "tab:open"]) {
    pictures.add(key);
  }
});
afterAll(() => {
  fs.rmSync(root, { force: true, recursive: true });
});

it("a sweep keeps what any window has open, a page drawn inside a window not up yet included", async () => {
  const { sweepPictures } = await launch({});
  fs.writeFileSync(
    path.join(dir, "windows", "two.json"),
    JSON.stringify(holding("inside", "page:open")),
  );
  pictures.add("page:inside");
  await sweepPictures();
  expect([...pictures]).toEqual(["tab:open", "page:inside"]);
});

describe("a closed tab group's pictures", () => {
  it("outlive a launch while any window's closed list has the group", async () => {
    const { sweepPictures } = await launch({ two: [closedGroup("b")] });
    await sweepPictures();
    expect([...pictures]).toEqual(["group:b", "tab:b1", "tab:open"]);
  });

  it("stay while another window's list has the group, and go when only the asking window's did", async () => {
    const { forgetUnlistedPictures } = await launch({
      one: [closedGroup("a")],
      two: [closedGroup("b")],
    });
    await forgetUnlistedPictures({
      from: "one",
      keys: ["group:a", "tab:a1", "group:b", "tab:b1"],
    });
    expect([...pictures]).toEqual(["group:b", "tab:b1", "tab:open"]);
  });

  it("stay for a close the asking window lists before main has heard of it", async () => {
    const { forgetUnlistedPictures } = await launch({ one: [] });
    await forgetUnlistedPictures({
      closed: ["group:a"],
      from: "one",
      keys: ["group:a", "tab:a1"],
    });
    expect(pictures.has("group:a")).toBe(true);
    expect(pictures.has("tab:a1")).toBe(false);
  });

  it("go with a window that can no longer come back, but for a group merged into another", async () => {
    const { forgetWindowAndPictures } = await launch({
      gone: [closedGroup("a"), closedGroup("b")],
      two: [closedGroup("b")],
    });
    forgetWindowAndPictures("gone");
    await vi.waitFor(() => {
      expect([...pictures]).toEqual(["group:b", "tab:b1", "tab:open"]);
    });
  });

  it("are never kept with history off, by a close, a launch or turning it off", async () => {
    const { forgetClosedPictures, forgetUnlistedPictures, sweepPictures } =
      await launch({ one: [closedGroup("a")], two: [closedGroup("b")] });
    settings.history = false;
    await forgetUnlistedPictures({
      closed: ["group:a"],
      from: "one",
      keys: ["group:a"],
    });
    expect(pictures.has("group:a")).toBe(false);
    await forgetClosedPictures();
    expect([...pictures]).toEqual(["tab:open"]);
    pictures.add("group:b");
    await sweepPictures();
    expect([...pictures]).toEqual(["tab:open"]);
  });

  it("stay where the choice to keep history was not read, through a close and a launch", async () => {
    const { forgetUnlistedPictures, sweepPictures } = await launch({
      one: [closedGroup("a")],
      two: [closedGroup("b")],
    });
    settings.history = "not read";
    const all = [...pictures];
    await forgetUnlistedPictures({
      closed: ["group:a", "tab:a1"],
      from: "one",
      keys: ["group:a", "tab:a1"],
    });
    await sweepPictures();
    expect([...pictures]).toEqual(all);
  });
});
