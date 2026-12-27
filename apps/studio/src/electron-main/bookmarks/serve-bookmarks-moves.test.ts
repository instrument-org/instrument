import {
  addressOnThisComputer,
  type DeviceId,
  newDeviceId,
  openSyncedStore,
} from "@instrument-org/workspace/electron";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { fileAddressOf } from "@/shared/bookmark-address";

import { createBookmarkStore } from "./bookmark-store";
import {
  applyBookmarkOpsFromMain,
  bookmarkedUrls,
  moveBookmarks,
  openBookmarks,
} from "./serve-bookmarks";

const main = vi.hoisted(() => ({ folder: "" }));

vi.mock("electron", () => ({
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: () => undefined, on: () => undefined },
}));
vi.mock("@instrument-org/workspace/electron", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@instrument-org/workspace/electron")
  >()),
  runningDevicesFolder: () => workspaceLayout(main.folder),
}));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  getWorkspaceFolder: () => main.folder,
  workspaceMachineDir: () => path.join(main.folder, "machine"),
}));

const HERE = newDeviceId();
const THERE = newDeviceId();
/** Where the other computer has the same Instrument folder. */
const THERE_FOLDER = "/Users/other-mac-user/Instrument";

beforeAll(async () => {
  main.folder = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "bookmark-moves-")),
  );
  say(THERE, THERE_FOLDER);
  const there = await storeOf(THERE);
  await there.bookmarks.apply({
    client: "there",
    ops: [
      add("there", fileAddressOf(`${THERE_FOLDER}/Projects/Garden/beds.md`)),
    ],
    seq: 1,
  });
  there.close();
  const garden = path.join(main.folder, "Projects", "Garden");
  fs.mkdirSync(garden, { recursive: true });
  fs.writeFileSync(path.join(garden, "beds.md"), "beds");
  fs.writeFileSync(path.join(garden, "map.html"), "map");
  await openBookmarks(HERE);
});

afterAll(() => {
  fs.rmSync(main.folder, { force: true, recursive: true });
});

/** Says in a computer's `device.json` where it has the workspace. */
function say(device: DeviceId, workspace: string) {
  const dir = path.join(workspaceLayout(main.folder).devicesDir, device);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "device.json"),
    JSON.stringify({ name: "Mac", platform: "darwin", workspace }),
  );
}

async function storeOf(device: DeviceId) {
  const store = await openSyncedStore({
    device,
    devicesDir: workspaceLayout(main.folder).devicesDir,
    domain: "bookmarks",
    watch: false,
  });
  return {
    bookmarks: createBookmarkStore({ onChange: () => undefined, store }),
    close: store.close,
  };
}

function add(id: string, url: string) {
  return {
    bookmark: { id, order: 0, title: id, url },
    type: "add",
  } as const;
}

it("writes a bookmark in a renamed folder where every computer finds the file", async () => {
  const from = path.join(main.folder, "Projects", "Garden");
  const to = path.join(main.folder, "Projects", "Yard 2");
  const outside = fileAddressOf(path.join(main.folder, "Projects", "Gardens"));
  await applyBookmarkOpsFromMain([
    add("page", `${fileAddressOf(path.join(from, "map.html"))}?bed=2#north`),
    add("folder", fileAddressOf(from, { isFolder: true })),
    add("outside", outside),
    add("site", "https://example.com/"),
  ]);
  fs.renameSync(from, to);

  await moveBookmarks({ from, to });

  const { bookmarks, close } = await storeOf(THERE);
  const stored = new Map(
    bookmarks.snapshot().bookmarks.map(({ id, url }) => [id, url]),
  );
  close();
  expect(stored).toEqual(
    new Map([
      ["folder", fileAddressOf(to, { isFolder: true })],
      ["outside", outside],
      ["page", `${fileAddressOf(path.join(to, "map.html"))}?bed=2#north`],
      ["site", "https://example.com/"],
      ["there", fileAddressOf(path.join(to, "beds.md"))],
    ]),
  );
  // The other computer, a build before this one included, reads what is
  // stored through where this one says it has the folder.
  expect(
    addressOnThisComputer(stored.get("there") ?? "", {
      here: { workspace: THERE_FOLDER },
      others: [{ workspace: main.folder }],
    }),
  ).toBe(fileAddressOf(`${THERE_FOLDER}/Projects/Yard 2/beds.md`));
});

it("follows a computer that says its folder moved after the bookmark it wrote there arrived", async () => {
  const moved = "/Volumes/Archive/Instrument";
  const there = await storeOf(THERE);
  await there.bookmarks.apply({
    client: "there",
    ops: [add("late", fileAddressOf(`${moved}/late.md`))],
    seq: 2,
  });
  there.close();
  const here = fileAddressOf(path.join(main.folder, "late.md"));
  await vi.waitFor(() => {
    expect(bookmarkedUrls()).toContain(fileAddressOf(`${moved}/late.md`));
  });

  say(THERE, moved);

  await vi.waitFor(() => {
    expect(bookmarkedUrls()).toContain(here);
  });
});
