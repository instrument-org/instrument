import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import { newDeviceId } from "@instrument-org/workspace/device";
import {
  openSyncedStore,
  type storeFolders,
} from "@instrument-org/workspace/synced-stores";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { fileAddressOf, targetOfAddress } from "@/shared/bookmark-address";
import { fileHref, folderHref } from "@/shared/computer-href";
import { addFavorite, NO_FAVORITE_CHANGES } from "@/shared/favorite-places";

import { notedBookmarkMoves } from "../bookmarks/bookmark-moves";
import { createBookmarkStore } from "../bookmarks/bookmark-store";
import { openBookmarks } from "../bookmarks/serve-bookmarks";
import { createHistoryStore } from "../browser-view/history-store";
import { SAVED_HISTORIES_FILE } from "../browser-view/saved-histories";
import { MACHINE_PREFERENCES_NAME } from "../stores/machine/names";
import { registerAppStoredPaths } from "./app-stored-paths";
import { finishPendingMove, requestWorkspaceMove } from "./workspace-move";
import {
  resolveWorkspace,
  updateRegistry,
  NEW_WORKSPACE_MARKS,
  workspaceMachineDirOf,
  writeWorkspaceIdentity,
} from "@instrument-org/workspace/launch";

const main = vi.hoisted(() => ({ folder: "", machineDir: "" }));

vi.mock("electron", () => ({
  app: { getPath: () => "" },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: () => undefined, on: () => undefined },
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
  workspaceMachineDir: () => main.machineDir,
}));

registerAppStoredPaths();

/** Chromium's own record of a page, which has the page's address in it. */
const PAGE_STATE = "c3RhdGU=";
const ID = "01K0000000000000000000MOVE";
const DEVICE = newDeviceId();

let root: string;
let userDataDir: string;
let old: string;
let picked: string;
let machineDir: string;
/** A file, a page and a folder in the Instrument folder, and the project the file is in. */
let at: { file: string; folder: string; page: string };

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ws-paths-")));
  userDataDir = path.join(root, "Application Support", "Instrument");
  old = path.join(root, "Garden notes & plans");
  picked = path.join(root, "Documents", "Instrument");
  at = {
    file: path.join(old, "Projects", "Garden", "plan.md"),
    folder: path.join(old, "Projects", "Garden"),
    page: path.join(old, "Files", "page.html"),
  };
  write(at.file, "plan");
  write(at.page, "<p>page</p>");
  fs.mkdirSync(picked, { recursive: true });
  resolveWorkspace({ pin: undefined, userDataDir });
  writeWorkspaceIdentity(old, {
    color: "gray",
    createdBy: { kind: "person" },
    ...NEW_WORKSPACE_MARKS,
    id: ID,
    name: "Default",
  });
  updateRegistry(userDataDir, (registry) => ({
    ...registry,
    workspaces: registry.workspaces.map((entry) => ({
      ...entry,
      path: old,
      workspaceId: ID,
    })),
  }));
  machineDir = workspaceMachineDirOf(userDataDir, "default");
  fs.mkdirSync(workspaceLayout(old).chatsDir, { recursive: true });
  main.folder = picked;
  main.machineDir = machineDir;
});

afterEach(() => {
  fs.rmSync(root, { force: true, recursive: true });
});

function write(file: string, contents: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    typeof contents === "string" ? contents : JSON.stringify(contents),
  );
}

/**
 * What to put in one place the app keeps things, with a path into the
 * Instrument folder in everything there that can have one, or why nothing
 * there has to follow the folder.
 */
type Kept = string | ((place: string) => Promise<void> | void);

/**
 * Everything this computer keeps for a workspace. A new entry is a type error
 * here until it says what it keeps of the Instrument folder.
 */
const ON_THIS_COMPUTER: Record<keyof typeof WORKSPACE_MACHINE_ENTRIES, Kept> = {
  actions: "a log of what was done, naming each file as it was then",
  agentState: "choices, none of them a place",
  appServers: "the installed servers of connected apps",
  bookmarkMoves: "the move itself, until the bookmarks have followed it",
  browser: (dir) => {
    write(path.join(dir, "downloads.json"), {
      downloads: [{ id: "d", path: at.page, state: "completed" }],
    });
    write(path.join(dir, SAVED_HISTORIES_FILE), {
      "tabs.v1": [
        {
          entries: [
            {
              pageState: PAGE_STATE,
              title: "Page",
              url: fileAddressOf(at.page),
            },
          ],
          index: 0,
          targetId: "tab_01K00000000000000000000000",
        },
      ],
    });
    const history = createHistoryStore(path.join(dir, "history.db"));
    history.addFileOpen({ at: 1, path: at.file, via: "tab" });
    history.close();
  },
  claudeAccount: "a sign-in",
  claudeAccounts: "sign-ins",
  claudeUsage: "percentages and times",
  database: "an index rebuilt from the chats",
  feedbackOffers: "times",
  imageModel: "a model",
  keys: "sign-ins and keys",
  localApps: "apps, by their own addresses",
  macosAllowed: "bundle ids",
  moveLock: "the launch making the move",
  movedOutputs: (file) => {
    write(file, { c1: { "output/page.html": at.page } });
  },
  openMark: "a process id",
  owner: "the workspace's id",
  permissions: (file) => {
    write(file, {
      chats: {
        c1: {
          denials: [{ kind: "folder", target: at.folder }],
          grants: [{ grantedAt: "", path: at.file, source: "card" }],
        },
      },
      folders: [{ addedAt: "", level: "read", path: at.folder }],
    });
  },
  preferences: "choices, none of them a place",
  projectFolders: (file) => {
    write(file, {
      projects: { p1: { folders: [{ addedAt: "", path: at.folder }] } },
    });
  },
  ratingCards: "times",
  records: "the copy of the workspace's own records",
  skillFolders:
    "skills folders outside the Instrument folder, which are asked about again where one moved",
  storedPathMoves: "the move itself, until each store has followed it",
  state: "what was typed and picked, and pages of the app",
  stayAwake: "a process id and a time",
  unsavedEdits:
    "edited files by where they were, found by their bytes where they moved",
  upgradeLeftovers: "what a 1.x upgrade set aside",
  videoJobs:
    "videos being made, one saved in the chat's work folder where its place is gone",
  videoModel: "a model",
  waitingOps:
    "changes sent as the app started, written to their stores once those open",
  window: (dir) => {
    write(path.join(dir, "layout.json"), { "closes-waiting.v2": tabs() });
    write(path.join(dir, "groups.json"), { "window-tabs.v9/g1": tabs() });
    write(path.join(dir, "view.json"), {
      "computer-folder-views.v2": { [at.folder]: { view: "list" } },
      "computer-open-folders.v1": [at.folder],
    });
    write(path.join(dir, "windows", "w1.json"), { "app-tabs.v3": tabs() });
  },
  workFolders: "names",
};

/** Tabs left open on a file, a folder and a page, however each is written. */
function tabs() {
  return {
    tabs: [
      { href: fileHref(at.file), kind: "screen" },
      { href: folderHref(at.folder), kind: "screen" },
      {
        href: folderHref(root, {
          path: `${path.relative(root, at.folder)}/`,
          select: `${path.relative(root, at.folder)}/plan.md`,
        }),
        kind: "screen",
      },
      { kind: "page", url: fileAddressOf(at.page) },
    ],
  };
}

type SyncedDomain = Parameters<typeof storeFolders>[0];

/**
 * Every synced store, what it says of the Instrument folder put there under
 * a key, or why it never names a place in it.
 */
const SYNCED: Record<SyncedDomain, string | (() => unknown[])> = {
  apps: "apps, by their own addresses",
  bookmarks: () =>
    [at.file, at.page, at.folder].map((each, order) => ({
      order,
      title: path.basename(each),
      url: fileAddressOf(each, { isFolder: each === at.folder }),
    })),
  chatfoldermoves: "names in the workspace, from its top level",
  dismissals: "names of cards",
  extensions: "extensions, by name",
  guides: "steps, by the guide's address",
  memory: "what to remember, in words",
  onboarding: "answers",
  outsidelinks: "links, a file in the Instrument folder by its place there",
  projects: "a folder from the workspace's top level",
  purged: "chat ids",
  settings: "choices, none of them a place",
};

/** Files searched for the old address by what they read as, not by their bytes. */
const READ_THROUGH_THEIR_STORE = [
  // A synced store's file only grows: its keys are read below.
  /[\\/]devices[\\/]/,
  // SQLite leaves a row's former bytes in the file.
  /history\.db/,
];

it("leaves the Instrument folder's old address nowhere after a move from Settings", async () => {
  for (const [entry, kept] of Object.entries(ON_THIS_COMPUTER)) {
    if (typeof kept === "function") {
      const name =
        WORKSPACE_MACHINE_ENTRIES[
          entry as keyof typeof WORKSPACE_MACHINE_ENTRIES
        ];
      await kept(path.join(machineDir, name));
    }
  }
  write(path.join(userDataDir, `${MACHINE_PREFERENCES_NAME}.json`), {
    favoriteChanges: addFavorite(NO_FAVORITE_CHANGES, at.folder),
  });
  write(
    path.join(workspaceLayout(old).dataDir, "drafts", "2026-10-16", "DRAFT.md"),
    [
      "---",
      'id: "d1"',
      "created: 2026-10-16T00:00:00Z",
      "updated: 2026-10-16T00:00:00Z",
      "context:",
      `  - ${JSON.stringify(at.file)}`,
      "---",
      "",
      "Have a look at this.\n",
    ].join("\n"),
  );
  for (const [domain, kept] of Object.entries(SYNCED)) {
    if (typeof kept === "function") {
      const store = await synced(domain as SyncedDomain, old);
      await store.apply(
        kept().map((value, index) => ({
          key: `bookmark/${index.toString()}`,
          t: "set",
          value,
        })),
      );
      store.close();
    }
  }
  expect(filesNaming(old).length).toBeGreaterThan(8);

  const { workspace } = resolveWorkspace({ pin: undefined, userDataDir });
  requestWorkspaceMove({ target: picked, userDataDir, workspace });
  const finished = finishPendingMove({
    temporaryDirs: [],
    userDataDir,
    workspace: resolveWorkspace({ pin: undefined, userDataDir }).workspace,
  });
  expect(finished.workspace.path).toBe(picked);
  await openBookmarks(DEVICE);
  await vi.waitFor(() => {
    expect(notedBookmarkMoves(machineDir)).toEqual([]);
  });

  expect(filesNaming(old)).toEqual([]);
  expect(
    fs.readFileSync(
      path.join(
        machineDir,
        WORKSPACE_MACHINE_ENTRIES.browser,
        SAVED_HISTORIES_FILE,
      ),
      "utf8",
    ),
  ).not.toContain(PAGE_STATE);
  const history = createHistoryStore(
    path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.browser, "history.db"),
  );
  expect(history.openedFiles(10).map((file) => file.path)).toEqual([
    at.file.replace(old, picked),
  ]);
  history.close();
  for (const domain of Object.keys(SYNCED) as SyncedDomain[]) {
    const store = await synced(domain, picked);
    expect(namesIn(JSON.stringify([...store.entries()]), old)).toBe(false);
    store.close();
  }
  // And each bookmark opens the thing it was kept for, a folder still a folder.
  const store = await synced("bookmarks", picked);
  const { bookmarks } = createBookmarkStore({
    onChange: () => undefined,
    store,
  }).snapshot();
  store.close();
  expect(bookmarks.map(({ url }) => targetOfAddress(url))).toEqual(
    [at.file, at.page, at.folder].map((each) => ({
      isFolder: each === at.folder,
      kind: "path",
      path: each.replace(old, picked),
    })),
  );
});

function synced(domain: SyncedDomain, rootDir: string) {
  return openSyncedStore({
    device: DEVICE,
    devicesDir: workspaceLayout(rootDir).devicesDir,
    domain,
    watch: false,
  });
}

/** Whether a file's text has a path in it, in any way the app writes one: as it is, in JSON, in a query and in a `file://` address. */
function namesIn(text: string, hostPath: string) {
  const encoded = encodeURIComponent(hostPath);
  return [
    hostPath,
    JSON.stringify(hostPath).slice(1, -1),
    encoded,
    encoded.replaceAll("%20", "+"),
    fileAddressOf(hostPath),
  ].some((spelled) => text.includes(spelled));
}

/** Every file the app keeps, here and in the workspace, with a path in it. */
function filesNaming(hostPath: string) {
  return [userDataDir, old, picked]
    .filter((dir) => fs.existsSync(dir))
    .flatMap((dir) =>
      fs
        .readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.join(entry.parentPath, entry.name)),
    )
    .filter(
      (file) =>
        !READ_THROUGH_THEIR_STORE.some((pattern) => pattern.test(file)) &&
        namesIn(fs.readFileSync(file, "utf8"), hostPath),
    );
}
