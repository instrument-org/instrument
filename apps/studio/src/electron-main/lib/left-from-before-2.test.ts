import {
  defaultWorkspacePath,
  NEW_WORKSPACE_MARKS,
  readRegistry,
  readWorkspaceIdentity,
  updateRegistry,
} from "@instrument-org/workspace/launch";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resolveLaunchWorkspace } from "./open-workspace";
import { placeWorkspace } from "./place-workspace";
import { checkMoveTarget } from "./workspace-move";

/**
 * What a launch does over what an earlier build left in the app's data. After
 * 1.x or a 2.0 beta up to beta.61 it is a first launch, and nothing of theirs
 * is read or changed. After any build since, stable 2.0.0 and up included,
 * the workspace opens: taking one of those for an old one would show the
 * person none of their chats.
 */

vi.mock("electron", () => ({ app: { getPath: () => "", isPackaged: false } }));

let userDataDir: string;
let home: string;
const log = { info: vi.fn(), warn: vi.fn() };

beforeEach(() => {
  const base = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "left-before-2-")),
  );
  userDataDir = path.join(base, "userdata");
  home = path.join(base, "home");
  fs.mkdirSync(userDataDir);
  fs.mkdirSync(home);
});

afterEach(() => {
  fs.rmSync(path.dirname(userDataDir), { force: true, recursive: true });
});

/** Writes files into userData: text as it is, anything else as JSON. */
function write(files: Record<string, unknown>) {
  for (const [name, contents] of Object.entries(files)) {
    const file = path.join(userDataDir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      typeof contents === "string" ? contents : JSON.stringify(contents),
    );
  }
}

/** Every file in userData, with what it holds. */
function filesNow(): Record<string, string> {
  return Object.fromEntries(
    fs
      .readdirSync(userDataDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const file = path.join(entry.parentPath, entry.name);
        return [
          path.relative(userDataDir, file),
          fs.readFileSync(file, "utf8"),
        ];
      }),
  );
}

function launch() {
  return resolveLaunchWorkspace({ log, pin: undefined, userDataDir });
}

/** What 1.6.15 keeps: its stores at the root, its work in `workspace/`. */
const LEFT_BY_1X = {
  "app-state.json": { hasCompletedProviderSetup: true, telemetryId: "anon-1" },
  "preferences.json": { lastLaunchedVersion: "1.6.15", theme: "dark" },
  "providers.json.enc": "a sealed key",
  "session.json.enc": "a sealed sign-in",
  "workspace/projects/Garden/.instrument/settings.json": { id: "prj_1" },
  "workspace/tasks/roses/.instrument/settings.json": { name: "Roses" },
  "workspace/tasks/roses/.instrument/task.db": "a database",
  "workspace/tasks/roses/output/plan.md": "Prune in March.",
};

/** What the first 2.0 betas keep: 1.x's stores, and chats beside the tasks. */
const LEFT_BY_BETA_0 = {
  "preferences.json": { lastLaunchedVersion: "2.0.0-beta.0" },
  "workspace/.instrument/.layout-version": "2",
  "workspace/chats/quiet-dishwashers/.instrument/task.db": "a database",
};

/** What beta.61 keeps: a registry, and a record with no id. */
const LEFT_BY_BETA_61 = {
  "machine-state.json": { lastLaunchedVersion: "2.0.0-beta.61" },
  "workspace/.instrument/.layout-version": "3",
  "workspace/.instrument/settings/keys/providers.json.enc": "a sealed key",
  "workspace/.instrument/workspace.json": {
    color: "gray",
    createdBy: { kind: "person" },
    name: "Default",
    settingsVersion: 2,
  },
  "workspace/chats/quiet-dishwashers/.instrument/task.db": "a database",
  "workspaces.json": {
    active: "default",
    workspaces: [{ id: "default", lastOpenedAt: 1, path: "workspace" }],
  },
};

describe("a workspace 1.x or an early 2.0 beta left", () => {
  it.each([
    ["1.6.15", LEFT_BY_1X],
    ["2.0.0-beta.0", LEFT_BY_BETA_0],
    ["2.0.0-beta.61", LEFT_BY_BETA_61],
  ])("starts %s over as new, with its files as they were", (_, left) => {
    write(left);
    const before = filesNow();

    const first = launch();
    expect(first).toEqual({
      id: "default",
      kind: "unplaced",
      machineDir: path.join(userDataDir, "machine", "default"),
    });
    expect(filesNow()).toEqual(before);
    // Quit at the folder step, and opened again.
    expect(launch()).toEqual(first);
    if (first.kind !== "unplaced") {
      return;
    }

    const dir = path.join(home, "Instrument");
    fs.mkdirSync(dir);
    expect(
      checkMoveTarget({
        home,
        target: dir,
        temporaryDirs: [],
        userDataDir,
        workspace: { id: first.id, path: undefined, pinned: false },
      }),
    ).toEqual({ kind: "movable" });
    placeWorkspace({ dir, home, log, unplaced: first, userDataDir });

    expect(fs.readdirSync(dir)).toEqual([".instrument"]);
    expect(readWorkspaceIdentity(dir)).toMatchObject(NEW_WORKSPACE_MARKS);
    expect(readRegistry(userDataDir).workspaces).toMatchObject([
      { id: "default", path: dir },
    ]);
    // The registry says where the workspace is now, as it does after any move.
    const { "workspaces.json": _registry, ...kept } = before;
    expect(filesNow()).toMatchObject(kept);
    expect(launch()).toMatchObject({ kind: "open", workspace: { path: dir } });
  });
});

/** The record stable 2.0.0 leaves in a workspace it has brought all the way. */
const RECORD = {
  chatRecordsConverted: true,
  color: "gray",
  createdBy: { kind: "person" },
  formatVersion: 2,
  id: "01K7ZQ2N4C0000000000000000",
  layoutVersion: 9,
  legacyProjectsMigrated: true,
  name: "Default",
  settingsVersion: 2,
};

const REGISTRY = {
  active: "default",
  workspaces: [{ id: "default", path: "workspace", workspaceId: RECORD.id }],
};

describe("a workspace a build since has opened", () => {
  it.each<[string, Record<string, unknown>]>([
    [
      "brought all the way",
      {
        "workspace/.instrument/workspace.json": RECORD,
        "workspaces.json": REGISTRY,
      },
    ],
    [
      "one chat never converted, its folders never finished",
      {
        "workspace/.instrument/workspace.json": {
          ...RECORD,
          chatRecordsConverted: undefined,
          formatVersion: 1,
          layoutVersion: undefined,
        },
        "workspaces.json": REGISTRY,
      },
    ],
    [
      "nothing converted yet, no more than an id",
      {
        "workspace/.instrument/workspace.json": { id: RECORD.id },
        "workspace/tasks/roses/.instrument/task.db": "a database",
      },
    ],
    [
      "1.x's stores still at the root",
      {
        ...LEFT_BY_1X,
        "workspace/.instrument/workspace.json": RECORD,
        "workspaces.json": REGISTRY,
      },
    ],
    ["its registry gone", { "workspace/.instrument/workspace.json": RECORD }],
    [
      "its id gone, known by its format",
      { "workspace/.instrument/workspace.json": { formatVersion: 2 } },
    ],
    [
      "its id gone, known by its layout",
      { "workspace/.instrument/workspace.json": { layoutVersion: 9 } },
    ],
    [
      "its record damaged",
      { "workspace/.instrument/workspace.json": '{ "name": "Def' },
    ],
    [
      "its record gone, known by the registry",
      {
        "workspace/.instrument/chats/a-chat/log.jsonl": "{}",
        "workspaces.json": REGISTRY,
      },
    ],
    [
      "its record and registry gone, known by its device folder",
      { "workspace/.instrument/devices/dev_1/device.json": {} },
    ],
    [
      "its registry damaged, and an old folder beside it",
      { ...LEFT_BY_1X, "workspaces.json": '{ "active": "def' },
    ],
  ])("opens with %s", (_, left) => {
    write(left);

    expect(launch()).toMatchObject({
      kind: "open",
      workspace: { path: defaultWorkspacePath(userDataDir) },
    });
  });

  it("opens in the folder the person picked, whatever is still in the app's data", () => {
    const dir = path.join(home, "Kitchen");
    write({ ...LEFT_BY_1X });
    fs.mkdirSync(path.join(dir, ".instrument"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, ".instrument", "workspace.json"),
      JSON.stringify(RECORD),
    );
    updateRegistry(userDataDir, () => ({
      active: "default",
      workspaces: [{ id: "default", path: dir }],
    }));

    expect(launch()).toMatchObject({ kind: "open", workspace: { path: dir } });
  });
});

it.each([
  ["a new folder", undefined],
  ["a folder whose record is damaged", '{"color": "te'],
])("gives %s every mark", (_, record) => {
  const dir = path.join(home, "Kitchen");
  fs.mkdirSync(path.join(dir, "tasks"), { recursive: true });
  if (record !== undefined) {
    fs.mkdirSync(path.join(dir, ".instrument"));
    fs.writeFileSync(path.join(dir, ".instrument", "workspace.json"), record);
  }
  updateRegistry(userDataDir, () => ({
    active: "default",
    workspaces: [{ id: "default", path: dir }],
  }));

  expect(launch().kind).toBe("open");

  expect(readWorkspaceIdentity(dir)).toMatchObject(NEW_WORKSPACE_MARKS);
});

it("leaves the record of a chat no build could convert as it says", () => {
  const dir = path.join(home, "Kitchen");
  const record = { ...RECORD, formatVersion: 1, layoutVersion: 10 };
  const file = path.join(dir, ".instrument", "workspace.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(record));
  updateRegistry(userDataDir, () => ({
    active: "default",
    workspaces: [{ id: "default", path: dir }],
  }));

  expect(launch().kind).toBe("open");

  expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual(record);
});
