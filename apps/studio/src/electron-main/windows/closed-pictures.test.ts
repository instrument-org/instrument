import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { APP_TABS_KEY } from "@/shared/kept-state";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "closed-pictures-"));
let dir = "";
const settings = vi.hoisted(() => ({ keepsHistory: true }));
/** The keys there are pictures of. */
const pictures = vi.hoisted(() => new Set<string>());

vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceWindowDir: () => dir,
}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  keepsHistory: () => settings.keepsHistory,
}));
vi.mock("electron", () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { on: () => undefined },
}));
vi.mock("./hover-pictures", () => ({
  forgetHoverPictures: (keys: string[]) => {
    for (const key of keys) {
      pictures.delete(key);
    }
    return Promise.resolve();
  },
  keepOnlyHoverPictures: (keys: string[]) => {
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

/** A launch with each window's closed list on disk. */
async function launch(windows: Record<string, object[]>) {
  vi.resetModules();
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
  settings.keepsHistory = true;
  pictures.clear();
  for (const key of ["group:a", "tab:a1", "group:b", "tab:b1", "tab:open"]) {
    pictures.add(key);
  }
});
afterAll(() => {
  fs.rmSync(root, { force: true, recursive: true });
});

describe("a closed tab group's pictures", () => {
  it("outlive a launch while any window's closed list has the group", async () => {
    const { sweepHoverPictures } = await launch({ two: [closedGroup("b")] });
    await sweepHoverPictures(["tab:open"]);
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
    const { forgetClosedPictures, forgetUnlistedPictures, sweepHoverPictures } =
      await launch({ one: [closedGroup("a")], two: [closedGroup("b")] });
    settings.keepsHistory = false;
    await forgetUnlistedPictures({
      closed: ["group:a"],
      from: "one",
      keys: ["group:a"],
    });
    expect(pictures.has("group:a")).toBe(false);
    await forgetClosedPictures();
    expect([...pictures]).toEqual(["tab:open"]);
    pictures.add("group:b");
    await sweepHoverPictures(["tab:open"]);
    expect([...pictures]).toEqual(["tab:open"]);
  });
});
