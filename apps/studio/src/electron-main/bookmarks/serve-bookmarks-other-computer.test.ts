import { BOOKMARKS_CHANNEL, type BookmarksSnapshot } from "@/shared/bookmarks";
import {
  newDeviceId,
  openSyncedStore,
} from "@instrument-org/workspace/electron";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it, vi } from "vitest";

import { createBookmarkStore } from "./bookmark-store";
import { openBookmarks, serveBookmarks } from "./serve-bookmarks";

type Handler = (event: { returnValue?: unknown }) => unknown;

const main = vi.hoisted(() => ({
  folder: "",
  handlers: new Map<string, Handler>(),
}));

vi.mock("electron", () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: {
    handle: (channel: string, handler: Handler) => {
      main.handlers.set(channel, handler);
    },
    on: (channel: string, handler: Handler) => {
      main.handlers.set(channel, handler);
    },
  },
}));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  getWorkspaceFolder: () => main.folder,
}));
// The workspace's own devices folder, with no local copy between.
vi.mock("@/electron-main/lib/main-place", () => ({
  mainDevicesFolder: () => ({
    devicesDir: workspaceLayout(main.folder).devicesDir,
  }),
  mainStoreFolders: () => ({
    devicesDir: workspaceLayout(main.folder).devicesDir,
  }),
}));
vi.mock("../lib/electron-logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const HERE = newDeviceId();
const THERE = newDeviceId();

afterEach(() => {
  fs.rmSync(main.folder, { force: true, recursive: true });
});

it("serves a bookmark another computer kept to its file at the same file here", async () => {
  main.folder = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "bookmarks-elsewhere-")),
  );
  const { devicesDir } = workspaceLayout(main.folder);
  const otherWorkspace = "/Users/other-mac-user/Instrument";
  fs.mkdirSync(path.join(devicesDir, THERE), { recursive: true });
  fs.writeFileSync(
    path.join(devicesDir, THERE, "device.json"),
    JSON.stringify({
      home: "/Users/other-mac-user",
      name: "MacBook Air",
      platform: "darwin",
      workspace: otherWorkspace,
    }),
  );
  const synced = await openSyncedStore({
    device: THERE,
    devicesDir,
    domain: "bookmarks",
    watch: false,
  });
  await createBookmarkStore({ onChange: () => undefined, store: synced }).apply(
    {
      client: "there",
      ops: [
        {
          bookmark: {
            id: "file",
            order: 0,
            title: "Plan",
            url: `file://${otherWorkspace}/Files/Plan%20B.html`,
          },
          type: "add",
        },
        {
          bookmark: {
            id: "site",
            order: 1,
            title: "Site",
            url: "https://example.com/",
          },
          type: "add",
        },
      ],
      seq: 1,
    },
  );
  synced.close();

  serveBookmarks();
  await openBookmarks(HERE);
  const event: { returnValue?: unknown } = {};
  main.handlers.get(BOOKMARKS_CHANNEL.load)?.(event);
  const { bookmarks } = event.returnValue as BookmarksSnapshot;

  expect(bookmarks.map((each) => each.url)).toEqual([
    pathToFileURL(path.join(main.folder, "Files", "Plan B.html")).href,
    "https://example.com/",
  ]);
});
