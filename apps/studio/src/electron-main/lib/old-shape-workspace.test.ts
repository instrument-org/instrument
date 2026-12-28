import { newDeviceId } from "@instrument-org/workspace/device";
import { readWorkspace } from "@instrument-org/workspace/fixture-workspaces";
import {
  defaultWorkspacePath,
  isOldShape,
  NEW_WORKSPACE_MARKS,
  readWorkspaceIdentity,
  updateRegistry,
} from "@instrument-org/workspace/launch";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import {
  CopierClient,
  copierInThisProcess,
} from "@instrument-org/workspace/local-records";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { resolveLaunchWorkspace, settleMachineFolders } from "./open-workspace";

/**
 * A folder as 1.x or a 2.0 beta left it, opened by a launch: everything that
 * was in it is there after, byte for byte, and nothing says it was brought
 * into this build's shape, so 3.1.17, which brings it there, still does.
 */

vi.mock("electron", () => ({ app: { getPath: () => "", isPackaged: false } }));

let userDataDir: string;
let home: string;
const log = { info: vi.fn(), warn: vi.fn() };

beforeEach(() => {
  const base = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "old-shape-")),
  );
  userDataDir = path.join(base, "userdata");
  home = path.join(base, "home");
  fs.mkdirSync(userDataDir);
  fs.mkdirSync(home);
  log.info.mockClear();
  log.warn.mockClear();
});

afterEach(() => {
  fs.rmSync(path.dirname(userDataDir), { force: true, recursive: true });
});

function write(dir: string, files: Record<string, unknown>) {
  for (const [name, contents] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      typeof contents === "string" ? contents : JSON.stringify(contents),
    );
  }
}

/** Every folder under `dir`, and every file with what it holds. */
function contentsOf(dir: string): Map<string, string> {
  return new Map(
    fs
      .readdirSync(dir, { recursive: true, withFileTypes: true })
      .map((entry) => {
        const at = path.join(entry.parentPath, entry.name);
        return [
          path.relative(dir, at),
          entry.isDirectory() ? "a folder" : fs.readFileSync(at, "utf8"),
        ];
      }),
  );
}

/** Opens the workspace the launch finds, as a launch does up to its copier and its first list of chats. */
async function open() {
  const launch = resolveLaunchWorkspace({ log, pin: undefined, userDataDir });
  if (launch.kind !== "open") {
    throw new Error(`The workspace did not open: ${launch.kind}`);
  }
  const workspace = settleMachineFolders({
    home,
    log,
    userDataDir,
    workspace: launch.workspace,
  });
  const paths = {
    device: newDeviceId(),
    folderDataDir: workspaceLayout(workspace.path).dataDir,
    machineDir: workspace.machineDir,
  };
  const copier = new CopierClient({
    ...paths,
    connect: () =>
      copierInThisProcess(paths, {
        sendDelayMs: 0,
        steadyMs: 0,
        watch: false,
      }),
  });
  copier.start();
  await copier.settled();
  copier.stop();
  await readWorkspace({ ...workspace, rootDir: workspace.path, userDataDir });
  return workspace;
}

const IDENTITY = {
  color: "teal",
  createdBy: { kind: "person" },
  id: "01K7ZQ2N4C0000000000000000",
  name: "Kitchen",
};

/** What is in a beta's folder, in the top level and `.instrument/` it kept. */
const BETA_FILES = {
  ".instrument/bookmarks.json": { bookmarks: [{ id: "b1", title: "Pans" }] },
  ".instrument/chats/quiet-dishwashers/chat.db": "a database",
  ".instrument/chats/quiet-dishwashers/settings.json": { starred: true },
  ".instrument/drafts/2026-10-14/draft.md": "Find a quiet dishwasher.",
  ".instrument/memory/note.md": "Measures in grams.",
  ".instrument/topics/Cooking/TOPIC.md": "---\nid: top_1\n---\nIn grams.",
  "Apps/notes/APP.md": "---\nname: Notes\n---\n",
};

it.each([
  [
    "a 1.x workspace, with no record of its shape",
    () => {
      write(userDataDir, {
        "app-state.json": { hasCompletedProviderSetup: true },
        "preferences.json": { theme: "dark" },
      });
      write(defaultWorkspacePath(userDataDir), {
        "projects/Garden/.instrument/settings.json": { id: "prj_1" },
        "tasks/roses/.instrument/settings.json": { name: "Roses" },
        "tasks/roses/.instrument/task.db": "a database",
        "tasks/roses/output/plan.md": "Prune in March.",
      });
    },
  ],
  [
    "a beta's first shape, its settings in the workspace",
    () => {
      write(defaultWorkspacePath(userDataDir), {
        ...BETA_FILES,
        ".instrument/settings/keys/providers.json": { providers: [] },
        ".instrument/settings/preferences.json": { theme: "dark" },
        ".instrument/workspace.json": {
          ...IDENTITY,
          formatVersion: 0,
          settingsVersion: 1,
        },
      });
    },
  ],
  [
    "a beta's later shape, its chats in databases",
    () => {
      write(defaultWorkspacePath(userDataDir), {
        ...BETA_FILES,
        ".instrument/workspace.json": {
          ...IDENTITY,
          formatVersion: 1,
          layoutVersion: 8,
          settingsVersion: 2,
        },
      });
    },
  ],
  [
    "a beta's workspace in a folder the person picked",
    () => {
      const dir = path.join(home, "Kitchen");
      write(dir, {
        ...BETA_FILES,
        ".instrument/workspace.json": {
          ...IDENTITY,
          formatVersion: 1,
          layoutVersion: 7,
          settingsVersion: 2,
        },
      });
      updateRegistry(userDataDir, () => ({
        active: "default",
        workspaces: [{ id: "default", path: dir }],
      }));
    },
  ],
])("leaves %s as it was, unmarked", async (_, seed) => {
  seed();
  const base = path.dirname(userDataDir);
  const before = contentsOf(base);

  const { path: dir } = await open();
  // And a launch after it, on what the first one wrote.
  await open();

  const after = contentsOf(base);
  const record = path.relative(base, path.join(dir, ".instrument"));
  const identityFile = path.join(record, "workspace.json");
  const identity = JSON.parse(after.get(identityFile) ?? "") as object;
  for (const [name, contents] of before) {
    if (name !== identityFile && path.basename(name) !== "workspaces.json") {
      expect({ [name]: after.get(name) }).toEqual({ [name]: contents });
    }
  }
  // The record keeps what it said, and gains no more than an id.
  expect(identity).toMatchObject(
    JSON.parse(before.get(identityFile) ?? "{}") as object,
  );
  const marks = Object.keys(NEW_WORKSPACE_MARKS);
  const marked = (from: object) =>
    Object.entries(from).filter(
      ([key, value]) => marks.includes(key) && value !== 0,
    );
  expect(marked(identity)).toEqual(
    marked(JSON.parse(before.get(identityFile) ?? "{}") as object),
  );
  expect(isOldShape(dir)).toBe(true);
  expect(
    log.warn.mock.calls.filter(([line]) =>
      String(line).includes("as a build before 2.0 left it"),
    ),
  ).toHaveLength(2);
});

it.each([
  ["a new folder", undefined],
  ["a folder whose record is damaged", '{"color": "te'],
])("gives %s every mark", async (_, record) => {
  const dir = path.join(home, "Kitchen");
  write(dir, {
    "Notes/list.md": "Flour",
    // The person's own, though 1.x kept its tasks under this name.
    "tasks/today.md": "Buy flour",
    ...(record === undefined ? {} : { ".instrument/workspace.json": record }),
  });
  updateRegistry(userDataDir, () => ({
    active: "default",
    workspaces: [{ id: "default", path: dir }],
  }));

  await open();

  expect(readWorkspaceIdentity(dir)).toMatchObject(NEW_WORKSPACE_MARKS);
  expect(isOldShape(dir)).toBe(false);
});

it("keeps the marks of a workspace in this shape, one no build could convert a chat of included", async () => {
  const dir = path.join(home, "Kitchen");
  const identity = {
    ...IDENTITY,
    // What 3.1.17 leaves where a chat's database cannot be read.
    chatSettingsConverted: true,
    formatVersion: 1,
    layoutVersion: 10,
    legacyProjectsMigrated: true,
    settingsVersion: 2,
  };
  write(dir, {
    ".instrument/chats/quiet-dishwashers/chat.db": "a damaged database",
    ".instrument/workspace.json": identity,
  });
  updateRegistry(userDataDir, () => ({
    active: "default",
    workspaces: [{ id: "default", path: dir }],
  }));

  await open();

  const { dataDir } = workspaceLayout(dir);
  expect(
    JSON.parse(fs.readFileSync(path.join(dataDir, "workspace.json"), "utf8")),
  ).toEqual(identity);
  expect(isOldShape(dir)).toBe(false);
});
