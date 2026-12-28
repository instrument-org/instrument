// The package root re-exports the gateway's Hono app and every model-fetching
// path with it, which is around a second of module evaluation per test file --
// paid once for each of them, since every file gets its own module registry.
// This subpath is a leaf, so the setup every test file loads stays cheap.
import { noopModelCache } from "@instrument-org/ai-gateway/model-cache";
import "../../scripts/lib/temporal-global";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll } from "vitest";

import { createMemoryAppsConfig } from "../lib/apps/memory-config";
import { installProcessWide } from "../lib/process-wide";
import { installReporter } from "../lib/reporter";
import { createEventStream } from "../lib/event-stream";
import { readChatIndexOnFirstUse } from "../lib/chat-index-first-use";
import {
  mxcTestConfig,
  mxcTestDataDir,
  mxcTestWorkFoldersDir,
} from "./helpers/mxc-test-config";
import { PERSON_ALLOWS } from "./helpers/person-allows";
import { MOCK_WORKSPACE_ROOT } from "./helpers/mock-workspace-root";
import { refuseRealBrowsers } from "./helpers/refuse-real-browsers";
import { refuseOverOpenDatabasesLikeWindows } from "./helpers/windows-file-locks";
import {
  getWorkspaceConfig,
  setWorkspaceConfig,
} from "../lib/workspace-config";
import { writeWorkspaceRecord } from "./helpers/workspace-record";
import { workspaceLayout } from "../lib/workspace-layout";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../schemas/paths";
import { unavailableWebSearchClient } from "../schemas/web-search";
import { newDeviceId } from "../lib/records/device-id";
import { type BrowserEvent, type WorkspaceConfig } from "../types";

// A worker in the forks pool outlives its run when the run is killed (a hook's
// deadline, a shell timeout, Ctrl-C), and one in a test that never settles
// stays forever. It exits once the channel to the run closes, listening once
// however many test files it runs.
const exitsWithRun = Symbol.for("instrument.exitsWithRun");
if (!Reflect.has(process, exitsWithRun)) {
  Reflect.set(process, exitsWithRun, true);
  process.once("disconnect", () => process.exit(1));
}

refuseOverOpenDatabasesLikeWindows();
refuseRealBrowsers();

const rootDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "instrument-workspace-test-"),
);
await writeWorkspaceRecord(rootDir);
const tasksDir = path.join(rootDir, "tasks");
const layout = workspaceLayout(rootDir);
// Outside the workspace, as this computer's folder for it is.
const machineDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "instrument-workspace-machine-test-"),
);
const noop = () => {
  return;
};

// Install a workspace config for every test, the way startWorkspace does
// at boot in production. Without it, code that reads getWorkspaceConfig() would
// need an "if initialized" escape hatch just to survive tests. Tests that need
// specific paths override it (createMockChatConfig). Keep this setup free of
// runtime imports from `../types`, which would preload `store-id` before
// `vi.mock(import("ulid"))` runs in snapshot tests.
// Each test points the config at chats folders of its own, which no launch
// has read the chat index of.
readChatIndexOnFirstUse();
// Reports go nowhere until the hook below reports to main over a port.
installReporter(noop);
const setupConfig: WorkspaceConfig = {
  apps: createMemoryAppsConfig(),
  appVersion: "0.0.0-test",
  browser: {
    hasNoWindow: false,
    guestCost: () => null,
    isGuestAsleep: () => false,
    personInputAt: () => undefined,
    isGuestBusy: () => false,
    isGuestEdited: () => false,
    isGuestPopup: () => false,
    discardTarget: () => Promise.resolve(),
    contentBlocking: () => Promise.resolve({ task: true, workspace: true }),
    tabSound: () => Promise.resolve({ state: "silent" }),
    tabsWithSoundNews: () => [],
    takeTabSoundNews: () => Promise.resolve([]),
    getTargetMeta: () => null,
    getTargetAddress: (): string | undefined => {
      // No guest is ever live here, so there is no address to report.
      return;
    },
    // No guest is ever live here, so there is no address to report.
    getLoadedDocumentUrl: () => Promise.resolve(undefined),
    listTargets: () => Promise.resolve([]),
    whenTargetDestroyed: () => new Promise(noop),
    sendCommand: () => Promise.resolve({}),
    setAgentFileRoots: () => Promise.resolve(),
    sleepGuest: noop,
    events: (_targetId, signal) =>
      Promise.resolve(createEventStream<BrowserEvent>(signal).stream),
  },
  captureException: noop,
  deviceId: newDeviceId(),
  getAIProviderConfigs: () => [],
  modelCache: noopModelCache,
  nodeExecEnv: {},
  ...PERSON_ALLOWS,
  pnpmBinPath: AbsolutePathSchema.parse("/usr/bin/pnpm"),
  registryDir: AbsolutePathSchema.parse(path.join(rootDir, "registry")),
  rootDir: WorkspaceDirSchema.parse(rootDir),
  runtimeDir: AbsolutePathSchema.parse(path.join(rootDir, "runtime")),
  systemSkillsDir: AbsolutePathSchema.parse(
    path.join(rootDir, "system-skills"),
  ),
  chatsDir: AbsolutePathSchema.parse(layout.chatsDir),
  legacyTasksDir: WorkspaceDirSchema.parse(tasksDir),
  tempFolders: [],
  // Gone from where it was, as the Trash leaves it.
  trashItem: (target) =>
    fs.promises.rm(target, { force: true, recursive: true }),
  uvBinPath: AbsolutePathSchema.parse("/usr/bin/uv"),
  webSearch: unavailableWebSearchClient,
  workFoldersDir: AbsolutePathSchema.parse(path.join(machineDir, "work")),
  userDataDir: AbsolutePathSchema.parse(machineDir),
  workspaceMachineDir: AbsolutePathSchema.parse(machineDir),
  ...mxcTestConfig(),
};
setWorkspaceConfig(setupConfig);
installProcessWide({
  processWide: setupConfig,
  services: { files: setupConfig, preferences: setupConfig },
});

// A chat is written through its records, so every test has them, in its own
// temporary chats folder, the way the workspace puts them in place as it
// opens. `chatDir` is read per write, so a test that points the config at
// another folder is followed there. Nothing is synced: nothing here has to
// survive a power cut.
// Imported in a hook rather than at the top of this file: the records reach
// `store-id` for the ids they read, and anything this setup imports is loaded
// before a test file's `vi.mock(import("ulid"))` is registered, which would
// leave every snapshot of an id unmocked.
let testRecords: import("../lib/records/chat-records").ChatRecords | undefined;

// Every test reaches the config's functions as the workspace's host does:
// served by a main over a port and read back (`config-through-main.ts`), and
// reports through main's `captureException` there, as the host's reporter
// does. Set in a hook, as the records are, since what it imports reaches
// `store-id`.
// The link is never closed: a call a test leaves waiting stays waiting,
// where closing the link would fail it. A member a test sets itself
// (`setWorkspaceConfig`) is reached in process.

beforeAll(async () => {
  const { configThroughMain } = await import("./helpers/config-through-main");
  const config = getWorkspaceConfig();
  const fromMain = configThroughMain(config, {
    // A batch of notices that fails to post fails the test file.
    failed: (error) => {
      throw error;
    },
  });
  const throughMain = { ...config, ...fromMain.config };
  setWorkspaceConfig(throughMain);
  installProcessWide({
    processWide: throughMain,
    services: { files: throughMain, preferences: throughMain },
  });
  installReporter(fromMain.config.captureException);
  const [{ ChatRecords, installChatRecords }, { chatDir }] = await Promise.all([
    import("../lib/records/chat-records"),
    import("../lib/record-folders"),
  ]);
  testRecords = new ChatRecords({
    app: "0.0.0-test",
    device: newDeviceId(),
    dirOf: chatDir,
    fsync: false,
  });
  installChatRecords(testRecords);
});

afterAll(async () => {
  const { installChatRecords } = await import("../lib/records/chat-records");
  installChatRecords(undefined);
  await testRecords?.dispose();
  testRecords = undefined;
  // The folders this file made, which are a test file's each: left
  // behind, a run of the suite adds a few hundred to the machine's temporary
  // folder, and enough runs fill it to the point where nothing on the
  // machine can make another one.
  for (const dir of [
    rootDir,
    machineDir,
    MOCK_WORKSPACE_ROOT,
    mxcTestDataDir(),
    mxcTestWorkFoldersDir(),
  ]) {
    if (dir === undefined) {
      continue;
    }
    fs.rmSync(dir, { force: true, recursive: true });
  }
});
