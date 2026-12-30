import "../../scripts/lib/temporal-global";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll } from "vitest";

import { installProcessWide } from "../lib/process-wide";
import { installReporter } from "../lib/reporter";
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
import { writeWorkspaceRecord } from "./helpers/workspace-record";
import { workspaceLayout } from "../lib/workspace-layout";
import { installPlaces } from "../lib/workspace-places";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../schemas/paths";
import { newDeviceId } from "../lib/records/device-id";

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

// Every test has places, which throw when read before they are installed, and
// what the whole process does alike, as startWorkspace installs them. A test
// that needs specific paths sets them (usePlaces, createMockChatConfig). Keep
// this setup free of runtime imports from `../types`, which would preload
// `store-id` before `vi.mock(import("ulid"))` runs in snapshot tests.
// Each test points its places at chats folders of its own, which no launch
// has read the chat index of.
readChatIndexOnFirstUse();
installReporter(noop);
installPlaces({
  appVersion: "0.0.0-test",
  chatsDir: AbsolutePathSchema.parse(layout.chatsDir),
  deviceId: newDeviceId(),
  legacyTasksDir: WorkspaceDirSchema.parse(tasksDir),
  nodeExecEnv: {},
  pnpmBinPath: AbsolutePathSchema.parse("/usr/bin/pnpm"),
  registryDir: AbsolutePathSchema.parse(path.join(rootDir, "registry")),
  rootDir: WorkspaceDirSchema.parse(rootDir),
  runtimeDir: AbsolutePathSchema.parse(path.join(rootDir, "runtime")),
  systemSkillsDir: AbsolutePathSchema.parse(
    path.join(rootDir, "system-skills"),
  ),
  tempFolders: [],
  userDataDir: AbsolutePathSchema.parse(machineDir),
  uvBinPath: AbsolutePathSchema.parse("/usr/bin/uv"),
  workFoldersDir: AbsolutePathSchema.parse(path.join(machineDir, "work")),
  workspaceMachineDir: AbsolutePathSchema.parse(machineDir),
  ...mxcTestConfig(),
});
installProcessWide({ files: {}, preferences: PERSON_ALLOWS });

// A chat is written through its records, so every test has them, in its own
// temporary chats folder, the way the workspace puts them in place as it
// opens. `recordsDir` is read per write, so a test that points its places at
// another folder is followed there. Nothing is synced: nothing here has to
// survive a power cut.
// Imported in a hook rather than at the top of this file: the records reach
// `store-id` for the ids they read, and anything this setup imports is loaded
// before a test file's `vi.mock(import("ulid"))` is registered, which would
// leave every snapshot of an id unmocked.
let testRecords: import("../lib/records/chat-records").ChatRecords | undefined;
beforeAll(async () => {
  const [{ ChatRecords, installChatRecords }, { recordsDir }, { roomToSave }] =
    await Promise.all([
      import("../lib/records/chat-records"),
      import("../lib/record-folders"),
      import("../lib/room-wait"),
    ]);
  testRecords = new ChatRecords({
    app: "0.0.0-test",
    device: newDeviceId(),
    dirOf: recordsDir,
    fsync: false,
    roomToSave,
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
