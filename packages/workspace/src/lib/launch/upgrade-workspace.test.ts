import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { newDeviceId } from "../records/device-id";
import {
  type BootMigrations,
  type LaunchUpgrades,
  upgradeWorkspace,
  upgradeWorkspaceStores,
} from "./upgrade-workspace";

/**
 * The order of the launch's upgrades, which every process that starts the
 * workspace makes the same way: each of the host's boot migrations and
 * each of the process's own steps, as they are called. What each step does
 * is tested where it is written; this pins only which comes before which.
 */

/** What each boot migration answers here: that it had nothing to do. */
const NOTHING_DONE: Record<string, unknown> = {
  adoptProjectFolders: { done: [], left: [] },
  convertChatSettingsFiles: { done: [], left: [] },
  convertProjectsToProjectFiles: { done: [], left: [] },
  convertWorkspaceChats: {
    chats: [],
    complete: true,
    counts: { "already-converted": 0, converted: 0, "no-store": 0 },
  },
  makeHeldLegacyProjects: { left: 0, made: 0 },
  markedWhereNoSettings: undefined,
  migrateWorkspaceLayout: {
    migration: {
      appFolders: { done: [], failed: 0 },
      chatRecords: { done: [], failed: 0 },
      conflictedTaskIds: [],
      legacyTasks: {
        adoptedCount: 0,
        emptyCount: 0,
        leftOver: 0,
        unreadable: [],
      },
      movedTaskCount: 0,
      removedBrowserProfileCloneCount: 0,
      swept: false,
    },
  },
  moveMemoriesToFolder: { kind: "none" },
  moveProjectFolders: { moved: 0 },
  moveProjectsToFolder: { kind: "none" },
  moveSkillsToFolder: { kind: "none" },
  projectFoldersAdopted: false,
  renameChatDatabases: { done: [], failed: 0 },
  restoreProjectNames: { restored: [] },
  settleKeyFolderCase: [],
  settleWorkspaceDb: { done: [], failed: 0 },
  writeDataDirReadme: false,
};

let base: string;
let calls: string[];

beforeEach(() => {
  base = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "upgrade-order-")),
  );
  calls = [];
});

afterEach(() => {
  fs.rmSync(base, { force: true, recursive: true });
});

function launch(): LaunchUpgrades {
  const rootDir = path.join(base, "workspace");
  fs.mkdirSync(path.join(rootDir, ".instrument", "chats"), { recursive: true });
  // `as`: a stand-in for the host's client that answers each migration it
  // is asked for with NOTHING_DONE, noting the call.
  const migrations = new Proxy(
    {},
    {
      get: (_, name: string) => () => {
        calls.push(name);
        return Promise.resolve(NOTHING_DONE[name]);
      },
    },
  ) as BootMigrations;
  return {
    appVersion: "0.0.0-test",
    capture: (error) => {
      throw error;
    },
    deviceId: newDeviceId(),
    log: { info: () => undefined, warn: () => undefined },
    machineDir: path.join(base, "machine"),
    migrations,
    noteChatsLeftBehind: () => {
      calls.push("main: noteChatsLeftBehind");
    },
    noteStartedOver: () => {
      calls.push("main: noteStartedOver");
    },
    openedWithoutRecords: rootDir,
    quitUnderWay: () => false,
    rewriteStoredPaths: () => [],
    rootDir,
    runEndedUnder: () => false,
    settleDrafts: () => {
      calls.push("main: settleDrafts");
      return Promise.resolve({
        converted: { done: [], left: [] },
        movedIn: { done: [], left: [] },
      });
    },
    timeStep: (name, step) => {
      calls.push(`time: ${name}`);
      return step();
    },
    userDataDir: base,
    whileUpdating: (step) => step(),
    withholdChats: () => {
      calls.push("main: withholdChats");
      return Promise.resolve();
    },
    workFoldersDir: path.join(base, "work"),
  };
}

it("upgrades a workspace in the app's own data in the launch's order", async () => {
  await upgradeWorkspace({ ...launch(), inAppData: true });

  expect(calls).toMatchInlineSnapshot(`
    [
      "renameChatDatabases",
      "main: noteStartedOver",
      "markedWhereNoSettings",
      "migrateWorkspaceLayout",
      "time: upgrade.workspaceDatabase",
      "settleWorkspaceDb",
      "time: upgrade.convertChatDatabases",
      "convertWorkspaceChats",
      "main: withholdChats",
      "main: noteChatsLeftBehind",
      "time: upgrade.convertChatSettings",
      "convertChatSettingsFiles",
      "settleKeyFolderCase",
      "time: upgrade.moveMemory",
      "moveMemoriesToFolder",
      "time: upgrade.moveSkills",
      "moveSkillsToFolder",
      "time: upgrade.moveProjects",
      "moveProjectsToFolder",
      "time: upgrade.moveDraftsIn",
      "main: settleDrafts",
      "time: upgrade.writeDataDirReadme",
      "writeDataDirReadme",
    ]
  `);
});

it("upgrades the synced stores in the launch's order once the copier has looked", async () => {
  await upgradeWorkspaceStores({
    ...launch(),
    records: {
      lookedOnce: () => {
        calls.push("copier: lookedOnce");
        return Promise.resolve();
      },
    },
  });

  expect(calls).toMatchInlineSnapshot(`
    [
      "copier: lookedOnce",
      "makeHeldLegacyProjects",
      "projectFoldersAdopted",
      "convertProjectsToProjectFiles",
      "moveProjectFolders",
      "adoptProjectFolders",
      "restoreProjectNames",
    ]
  `);
});
