import {
  addressOnThisComputer,
  type DeviceId,
  newDeviceId,
} from "@instrument-org/workspace/device";
import { openSyncedStore } from "@instrument-org/workspace/synced-stores";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { fileAddressOf } from "@/shared/bookmark-address";

import { notedBookmarkMoves } from "./bookmark-moves";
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
vi.mock("@/electron-main/lib/main-place", () => {
  const folders = () => ({
    devicesDir: workspaceLayout(main.folder).devicesDir,
  });
  return { mainDevicesFolder: folders, mainStoreFolders: folders };
});
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  getWorkspaceFolder: () => main.folder,
  workspaceMachineDir: () => path.join(main.folder, "machine"),
}));

/** Holds this computer's writes of bookmarks back while it is set, and counts its looks for the others' changes. */
const disk = vi.hoisted(() => ({
  held: undefined as Promise<void> | undefined,
  looks: 0,
}));
vi.mock("@instrument-org/workspace/synced-stores", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("@instrument-org/workspace/synced-stores")
    >();
  return {
    ...real,
    openSyncedStore: async (
      options: Parameters<typeof real.openSyncedStore>[0],
    ) => {
      const store = await real.openSyncedStore(options);
      return {
        ...store,
        apply: async (ops: Parameters<typeof store.apply>[0]) => {
          await disk.held;
          await store.apply(ops);
        },
        caughtUp: async () => {
          await store.caughtUp();
          disk.looks += 1;
        },
      };
    },
  };
});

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

  await moveBookmarks([{ from, to }]);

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
  const here = pathToFileURL(path.join(main.folder, "late.md")).href;
  await vi.waitFor(() => {
    expect(bookmarkedUrls()).toContain(fileAddressOf(`${moved}/late.md`));
  });

  say(THERE, moved);

  await vi.waitFor(() => {
    expect(bookmarkedUrls()).toContain(here);
  });
});

it("follows a rename once the computer that kept the bookmark says where its folder is", async () => {
  const late = newDeviceId();
  const lateFolder = "/Users/late-mac-user/Instrument";
  const there = await storeOf(late);
  await there.bookmarks.apply({
    client: "late",
    ops: [add("unplaced", fileAddressOf(`${lateFolder}/Projects/Pond/a.md`))],
    seq: 1,
  });
  there.close();
  const from = path.join(main.folder, "Projects", "Pond");
  const to = path.join(main.folder, "Projects", "Lake");
  fs.mkdirSync(from);
  fs.writeFileSync(path.join(from, "a.md"), "a");
  await vi.waitFor(() => {
    expect(bookmarkedUrls()).toContain(
      fileAddressOf(`${lateFolder}/Projects/Pond/a.md`),
    );
  });
  fs.renameSync(from, to);
  await moveBookmarks([{ from, to }]);

  say(late, lateFolder);

  await vi.waitFor(() => {
    expect(bookmarkedUrls()).toContain(fileAddressOf(path.join(to, "a.md")));
    expect(notedBookmarkMoves(path.join(main.folder, "machine"))).toEqual([]);
  });
});

it("leaves a bookmark on its own file when the old name goes to another before it is written", async () => {
  const at = (name: string) => path.join(main.folder, name);
  for (const name of ["plan.md", "new.md"]) {
    fs.writeFileSync(at(name), name);
  }
  await applyBookmarkOpsFromMain([
    add("plan", fileAddressOf(at("plan.md"))),
    add("new", fileAddressOf(at("new.md"))),
  ]);
  const madeSince = Date.now() + 1000;

  fs.renameSync(at("plan.md"), at("plan-old.md"));
  const first = moveBookmarks([{ from: at("plan.md"), to: at("plan-old.md") }]);
  fs.renameSync(at("new.md"), at("plan.md"));
  const second = moveBookmarks([{ from: at("new.md"), to: at("plan.md") }]);
  // One kept by the old name meanwhile, on what has it now.
  vi.spyOn(Date, "now").mockReturnValue(madeSince);
  await applyBookmarkOpsFromMain([add("since", fileAddressOf(at("plan.md")))]);
  vi.restoreAllMocks();
  await Promise.all([first, second]);

  const { bookmarks, close } = await storeOf(THERE);
  const stored = new Map(
    bookmarks.snapshot().bookmarks.map(({ id, url }) => [id, url]),
  );
  close();
  expect(["plan", "new", "since"].map((id) => stored.get(id))).toEqual(
    ["plan-old.md", "plan.md", "plan.md"].map((name) =>
      fileAddressOf(at(name)),
    ),
  );
});

it("leaves an address the person gave a bookmark while an earlier change was being written", async () => {
  const from = path.join(main.folder, "draft.md");
  const to = path.join(main.folder, "final.md");
  fs.writeFileSync(from, "draft");
  await applyBookmarkOpsFromMain([add("edited", fileAddressOf(from))]);
  let land: () => void = () => undefined;
  disk.held = new Promise((resolve) => {
    land = resolve;
  });
  const writing = [
    applyBookmarkOpsFromMain([{ id: "edited", title: "a", type: "rename" }]),
    applyBookmarkOpsFromMain([
      { id: "edited", type: "setUrl", url: "https://edited.example/" },
    ]),
  ];
  const looks = disk.looks;
  fs.renameSync(from, to);
  const moving = moveBookmarks([{ from, to }]);
  await vi.waitFor(() => {
    expect(disk.looks).toBe(looks + 1);
  });
  // The move has read what it can by now.
  await new Promise((resolve) => setImmediate(resolve));
  disk.held = undefined;
  land();
  await Promise.all([...writing, moving]);

  expect(bookmarkedUrls()).toContain("https://edited.example/");
  expect(bookmarkedUrls()).not.toContain(fileAddressOf(to));
});

it("gives a bookmark the new spelling of a name that changed only in case", async () => {
  const from = path.join(main.folder, "Projects", "trips");
  const to = path.join(main.folder, "Projects", "Trips");
  fs.mkdirSync(from);
  await applyBookmarkOpsFromMain([
    add("case", fileAddressOf(from, { isFolder: true })),
  ]);
  fs.renameSync(from, to);

  await moveBookmarks([{ from, to }]);

  expect(bookmarkedUrls()).toContain(fileAddressOf(to, { isFolder: true }));
});
