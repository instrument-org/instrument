import {
  BOOKMARKS_CHANNEL,
  type BookmarkOpBatch,
  type BookmarksSnapshot,
} from "@/shared/bookmarks";
import { newDeviceId } from "@instrument-org/workspace/device";
import { type CopierClient } from "@instrument-org/workspace/local-records";
import { openSyncedStore } from "@instrument-org/workspace/synced-stores";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it, vi } from "vitest";

import { startMainPlace } from "@/tests/main-place";

import { createBookmarkStore } from "./bookmark-store";
import { openBookmarks, serveBookmarks } from "./serve-bookmarks";

type Handler = (event: { returnValue?: unknown }, batch?: unknown) => unknown;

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
  workspaceMachineDir: () => path.join(main.folder, "machine"),
}));
vi.mock("../lib/electron-logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const HERE = newDeviceId();
const THERE = newDeviceId();

let copier: CopierClient | undefined;

afterEach(() => {
  copier?.stop();
  fs.rmSync(main.folder, { force: true, recursive: true });
});

it("serves a bookmark another computer kept to its file at the same file here, and keeps one added here, in main's place", async () => {
  main.folder = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "bookmarks-elsewhere-")),
  );
  // Main's place, with no workspace places installed.
  copier = startMainPlace({ device: HERE, rootDir: main.folder });
  const devicesDir = copier.localDir;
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

  await main.handlers.get(BOOKMARKS_CHANNEL.apply)?.({}, {
    client: "window",
    ops: [
      {
        bookmark: {
          id: "here",
          order: 2,
          title: "Here",
          url: "https://here.example/",
        },
        type: "add",
      },
    ],
    seq: 1,
  } satisfies BookmarkOpBatch);
  expect(
    fs.readFileSync(path.join(devicesDir, HERE, "bookmarks.jsonl"), "utf8"),
  ).toContain("https://here.example/");
});
