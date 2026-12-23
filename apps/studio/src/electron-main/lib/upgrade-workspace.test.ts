import {
  loadWorkspaceFixture,
  seedWorkspace,
} from "@instrument-org/workspace/fixture-workspaces";
import {
  newDeviceId,
  projectFoldersAdopted,
  WORKSPACE_LAYOUT_VERSION,
} from "@instrument-org/workspace/electron";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

import {
  workspaceInAppData,
  workspaceMachineDir,
} from "./get-workspace-folder";
import { resolveLaunchWorkspace, settleMachineFolders } from "./open-workspace";
import { runLaunchUpgrades } from "@/tests/launch-upgrades";

import { beginWorkspaceRun } from "./workspace-run";
import {
  readWorkspaceIdentity,
  writeWorkspaceIdentity,
} from "@instrument-org/workspace/launch";

/**
 * The launch's steps over every chat, once a launch before has finished them
 * for the whole workspace: later launches read no chat's folder for them.
 */

const userData = vi.hoisted(() => ({ dir: "" }));

vi.mock("electron", () => ({
  app: {
    getPath: () => userData.dir,
    getVersion: () => "0.0.0-test",
    isPackaged: false,
  },
}));
vi.mock("./electron-logger", () => {
  const log = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
  return { logger: { ...log, scope: () => log } };
});
vi.mock("@/electron-main/lib/notices", () => ({
  noteChatsLeftBehind: vi.fn(),
}));

const base = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "upgrade-workspace-")),
);
afterAll(() => {
  fs.rmSync(base, { force: true, recursive: true });
});

const DEVICE = newDeviceId();
let rootDir = "";
let chatDir = "";

beforeAll(async () => {
  const userDataDir = path.join(base, "userdata");
  const home = `${userDataDir}-home`;
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  userData.dir = userDataDir;
  vi.stubEnv("INSTRUMENT_TEST_COPY", userDataDir);
  const log = { info: () => undefined, warn: () => undefined };
  await seedWorkspace({
    fixture: await loadWorkspaceFixture("documents"),
    home,
    userDataDir,
  });
  const launch = resolveLaunchWorkspace({
    log,
    packaged: false,
    pin: undefined,
    userDataDir,
  });
  if (launch.kind !== "open") {
    throw new Error(`The seeded workspace did not open: ${launch.kind}`);
  }
  const opened = settleMachineFolders({
    home,
    log,
    userDataDir,
    workspace: launch.workspace,
  });
  beginWorkspaceRun({ kind: "placed", workspace: opened });
  rootDir = opened.path;
  chatDir = path.join(
    workspaceLayout(rootDir).chatsDir,
    "red-and-blue-squares",
  );
  // A project as a build before 3.0 left it.
  fs.mkdirSync(path.join(rootDir, "Projects", "Kitchen"), { recursive: true });
  fs.writeFileSync(
    path.join(rootDir, "Projects", "Kitchen", ".instrument-project"),
    "prj_KITCHEN\n",
  );
});

const upgrade = () =>
  runLaunchUpgrades({
    deviceId: DEVICE,
    inAppData: workspaceInAppData(),
    rootDir,
  });

/** The projects store's lines as this device wrote them. */
const projectLines = () => {
  const file = path.join(
    workspaceLayout(rootDir).devicesDir,
    DEVICE,
    "projects.jsonl",
  );
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
};

it("adopts the projects an earlier build kept in Projects/, taking their id files away", async () => {
  await upgrade();

  expect(projectFoldersAdopted(workspaceMachineDir())).toBe(true);
  expect(fs.readdirSync(path.join(rootDir, "Projects", "Kitchen"))).toEqual([]);
  expect(projectLines()).toContain('"home":"Projects/Kitchen"');
});

it("makes no project of a folder put in Projects/ after", async () => {
  const scratch = path.join(rootDir, "Projects", "Scratch");
  fs.mkdirSync(scratch);
  const before = projectLines();

  await upgrade();

  expect(fs.readdirSync(scratch)).toEqual([]);
  expect(projectLines()).toBe(before);
});

it("marks the workspace once every chat is on its records and has no settings.json", async () => {
  await upgrade();

  expect(readWorkspaceIdentity(rootDir)).toMatchObject({
    chatRecordsConverted: true,
    chatSettingsConverted: true,
  });
});

it("keeps the marks of how far the layout upgrade brought the workspace", async () => {
  const {
    layoutVersion: _,
    legacyProjectsMigrated: __,
    ...identity
  } = readWorkspaceIdentity(rootDir);
  writeWorkspaceIdentity(rootDir, identity);

  await upgrade();

  expect(readWorkspaceIdentity(rootDir)).toMatchObject({
    layoutVersion: WORKSPACE_LAYOUT_VERSION,
    legacyProjectsMigrated: true,
  });
});

it("reads no chat's folder for them on a launch after", async () => {
  const settings = path.join(chatDir, "settings.json");
  fs.writeFileSync(settings, JSON.stringify({ modelURI: "openai/gpt" }));

  await upgrade();

  expect(fs.existsSync(settings)).toBe(true);

  // Without the mark, the launch carries the file and marks the workspace
  // again.
  const { chatSettingsConverted: _, ...identity } =
    readWorkspaceIdentity(rootDir);
  writeWorkspaceIdentity(rootDir, identity);

  await upgrade();

  expect(fs.existsSync(settings)).toBe(false);
  expect(readWorkspaceIdentity(rootDir).chatSettingsConverted).toBe(true);
});
