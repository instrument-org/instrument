import { newDeviceId } from "@instrument-org/workspace/device";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { fileAddressOf } from "@/shared/bookmark-address";
import { fileHref, folderHref } from "@/shared/computer-href";
import { addFavorite, NO_FAVORITE_CHANGES } from "@/shared/favorite-places";

import { notedBookmarkMoves } from "../bookmarks/bookmark-moves";
import {
  applyBookmarkOpsFromMain,
  bookmarkedUrls,
  openBookmarks,
} from "../bookmarks/serve-bookmarks";
import { allDownloads } from "../browser-view/download-list";
import {
  addOutsideLinks,
  openOutsideLinks,
  outsideLinks,
} from "../outside-links/serve-outside-links";
import { openDrafts } from "../drafts/serve-drafts";
import { getHistoryStore } from "../browser-view/history-store";
import { getMachinePreferences } from "../stores/machine/preferences";
import { getDownloadsStore } from "../stores/workspace/downloads";
import { getKeptState, setKeptState } from "../stores/workspace/kept-state";
import { followMove, projectFolderReader } from "./follow-move";

const main = vi.hoisted(() => ({ folder: "", machineDir: "" }));

vi.mock("electron", () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: () => undefined, on: () => undefined },
  shell: {},
}));
vi.mock("./main-place", () => {
  const folders = () => ({
    devicesDir: workspaceLayout(main.folder).devicesDir,
  });
  return { mainDevicesFolder: folders, mainStoreFolders: folders };
});
vi.mock(import("./get-workspace-folder"), async (importOriginal) => ({
  ...(await importOriginal()),
  getWorkspaceFolder: () => main.folder,
  workspaceBrowserDir: () => path.join(main.machineDir, "browser"),
  workspaceMachineDir: () => main.machineDir,
  workspaceWindowDir: () => path.join(main.machineDir, "window"),
}));

// electron-store finds this computer's folder through Electron itself, which
// no test has, so what it keeps is in memory here.
vi.mock("../stores/machine/preferences", () => {
  const kept = new Map<string, unknown>();
  return {
    getMachinePreferences: () => ({
      get: (key: string) => kept.get(key),
      set: (key: string, value: unknown) => kept.set(key, value),
    }),
  };
});

vi.mock(import("../stores/workspace/preferences"), async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    getWorkspaceFeatures: () => ({
      ...real.getWorkspaceFeatures(),
      outside_links: true,
    }),
  };
});

// The pages stand in guests, which need Electron; the manager's own tests move one.
const movePages = vi.hoisted(() => vi.fn());
vi.mock("../browser-view/manager", () => ({
  getBrowserViewManager: () => ({ movePages }),
}));

beforeAll(async () => {
  main.folder = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "follow-move-")),
  );
  main.machineDir = path.join(main.folder, "machine");
  fs.mkdirSync(path.join(main.machineDir, "browser"), { recursive: true });
  await openBookmarks(newDeviceId());
  await openOutsideLinks(newDeviceId());
});

afterAll(() => {
  getHistoryStore().close();
  fs.rmSync(main.folder, { force: true, recursive: true });
});

it("carries everything kept by path along with a project's renamed folder", async () => {
  const from = path.join(main.folder, "Projects", "Garden");
  const to = path.join(main.folder, "Projects", "Yard");
  const [was, is] = [from, to].map((folder) => path.join(folder, "beds.pdf"));
  if (was === undefined || is === undefined) {
    throw new Error("Two paths make two");
  }
  fs.mkdirSync(from, { recursive: true });
  fs.writeFileSync(was, "beds");
  const draft = path.join(
    workspaceLayout(main.folder).draftsDir,
    "2026-10-16",
    "DRAFT.md",
  );
  fs.mkdirSync(path.dirname(draft), { recursive: true });
  fs.writeFileSync(
    draft,
    `---
id: "d1"
created: 2026-10-16T00:00:00Z
updated: 2026-10-16T00:00:00Z
context:
  - "workspace:/Projects/Garden/beds.pdf"
---

Is there room for peas?
`,
  );
  openDrafts(newDeviceId(), { onDiskFull: () => undefined });
  getHistoryStore().addFileOpen({ at: 1, path: was, via: "tab" });
  getMachinePreferences().set(
    "favoriteChanges",
    addFavorite(NO_FAVORITE_CHANGES, from),
  );
  getDownloadsStore().set("downloads", [
    {
      filename: "beds.pdf",
      id: "d",
      path: was,
      receivedBytes: 4,
      startedAt: 1,
      state: "completed",
      totalBytes: 4,
      url: "https://example.com/beds.pdf",
    },
  ]);
  setKeptState("groups", "window-tabs.v9/g", { href: fileHref(was) });
  await applyBookmarkOpsFromMain([
    {
      bookmark: { id: "b", order: 0, title: "Beds", url: fileAddressOf(was) },
      type: "add",
    },
  ]);

  await addOutsideLinks([{ url: fileAddressOf(was) }]);

  fs.renameSync(from, to);
  void projectFolderReader.news?.({ from, to, type: "projectFolderMoved" });

  expect(getHistoryStore().openedFiles(5)).toMatchObject([{ path: is }]);
  expect(getMachinePreferences().get("favoriteChanges").added).toEqual([to]);
  expect(allDownloads()).toMatchObject([{ path: is }]);
  expect(getKeptState("groups", "window-tabs.v9/g")).toEqual({
    href: fileHref(is),
  });
  expect(movePages).toHaveBeenCalledOnce();
  await vi.waitFor(() => {
    expect(bookmarkedUrls()).toEqual([fileAddressOf(is)]);
    expect(outsideLinks()).toMatchObject([{ url: fileAddressOf(is) }]);
    expect(notedBookmarkMoves(main.machineDir)).toEqual([]);
  });
  await vi.waitFor(() => {
    const text = fs.readFileSync(draft, "utf8");
    expect(text).toContain("workspace:/Projects/Yard/beds.pdf");
    // Written for the move alone, so the draft keeps its place in the list.
    expect(text).toContain("updated: 2026-10-16T00:00:00Z");
  });
});

// Noted one by one, moving thousands holds every window up while each note is
// read back and written over.
it("follows the files one action moved, noting them for the bookmarks once", async () => {
  const names = ["peas.pdf", "beans.pdf"];
  const [from, to] = ["Seeds", "Shed"].map((name) =>
    path.join(main.folder, name),
  );
  if (from === undefined || to === undefined) {
    throw new Error("Two names make two");
  }
  fs.mkdirSync(from);
  fs.mkdirSync(to);
  const moves = names.map((name) => ({
    from: path.join(from, name),
    to: path.join(to, name),
  }));
  for (const [index, move] of moves.entries()) {
    fs.writeFileSync(move.from, "seeds");
    getHistoryStore().addFileOpen({ at: index, path: move.from, via: "tab" });
    fs.renameSync(move.from, move.to);
  }

  followMove(moves);

  expect(notedBookmarkMoves(main.machineDir)).toMatchObject([{ moves }]);
  const opened = getHistoryStore()
    .openedFiles(10)
    .map((file) => file.path);
  expect(opened).toEqual(expect.arrayContaining(moves.map((move) => move.to)));
});

it("moves every tab on a folder renamed in Files, and back, but where the one it was renamed in stands", () => {
  const from = path.join(main.folder, "Trips");
  const to = path.join(main.folder, "Travel");
  // The renaming tab stands beside the folder, with it one step back, one
  // ahead and in the screen it showed before.
  const tabs = (folder: string) => ({
    tabs: [
      {
        history: {
          entries: [folderHref(folder), folderHref(from), folderHref(folder)],
          index: 1,
        },
        href: folderHref(from),
        id: "tab_renaming",
        kind: "screen",
        past: [{ href: folderHref(folder), kind: "screen", visitId: "v" }],
      },
      {
        history: { entries: [folderHref(folder)], index: 0 },
        href: folderHref(folder),
        id: "tab_other",
        kind: "screen",
      },
    ],
  });
  const group = "window-tabs.v9/trips";
  setKeptState("groups", group, tabs(from));

  followMove([{ from, to }], { exceptTab: "tab_renaming" });
  expect(getKeptState("groups", group)).toEqual(tabs(to));

  followMove([{ from: to, to: from }]);
  expect(getKeptState("groups", group)).toEqual(tabs(from));
});
