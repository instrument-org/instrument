import { newDeviceId } from "@instrument-org/workspace/electron";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { fileAddressOf } from "@/shared/bookmark-address";
import { fileHref } from "@/shared/computer-href";
import { addFavorite, NO_FAVORITE_CHANGES } from "@/shared/favorite-places";

import {
  applyBookmarkOpsFromMain,
  bookmarkedUrls,
  openBookmarks,
} from "../bookmarks/serve-bookmarks";
import { allDownloads } from "../browser-view/download-list";
import { openDrafts } from "../drafts/serve-drafts";
import { getHistoryStore } from "../browser-view/history-store";
import { getMachinePreferences } from "../stores/machine/preferences";
import { getDownloadsStore } from "../stores/workspace/downloads";
import { getKeptState, setKeptState } from "../stores/workspace/kept-state";
import { projectFolderReader } from "./follow-move";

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

// The pages stand in guests, which need Electron; the manager's own tests move one.
const movePages = vi.hoisted(() => vi.fn());
vi.mock("../browser-view/manager", () => ({
  getBrowserViewManager: () => ({ movePages }),
}));

beforeAll(async () => {
  main.folder = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "follow-move-")),
  );
  main.machineDir = path.join(main.folder, "machine");
  fs.mkdirSync(path.join(main.machineDir, "browser"), { recursive: true });
  await openBookmarks(newDeviceId());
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
  });
  await vi.waitFor(() => {
    const text = fs.readFileSync(draft, "utf8");
    expect(text).toContain("workspace:/Projects/Yard/beds.pdf");
    // Written for the move alone, so the draft keeps its place in the list.
    expect(text).toContain("updated: 2026-10-16T00:00:00Z");
  });
});
