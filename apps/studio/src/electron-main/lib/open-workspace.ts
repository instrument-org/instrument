import { type LostFolder } from "@/shared/setup";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import path from "node:path";

import { cleanUpMachineData } from "./machine-cleanups";
import { moveMachineData } from "./machine-data-migration";
import {
  migrateMachineSettings,
  migrateWorkspaceSettings,
} from "./settings-migration";
import { settleWorkFolders } from "./work-folders";
import { waitForDownload } from "./wait-for-download";
import { finishPendingMove } from "./workspace-move";
import {
  inspectWorkspaceFolder,
  type WorkspaceRefusal,
} from "./workspace-refusal";
import { noteOpenedWithoutRecords, type WorkspaceRun } from "./workspace-run";
import {
  claimUnplacedMachineDir,
  DEFAULT_WORKSPACE_ID,
  isFirstLaunch,
  type OpenWorkspace,
  type ResolvedWorkspace,
  resolveWorkspace,
  workspaceMachineDirOf,
} from "@instrument-org/workspace/launch";

/**
 * How long the launch waits, with no window up yet, for a workspace's record
 * a cloud service keeps by name only. The record is a few hundred bytes, so
 * a service that is answering has it here well within this.
 */
const RECORD_DOWNLOAD_WAIT_MS = 2000;

/** Where the launch steps say what they did. */
interface LaunchLog {
  info: (message: string) => void;
  warn: (message: string) => void;
}

/**
 * The first half of opening a workspace at launch, before any store opens:
 * settles which workspace this process runs, makes a move to a folder the
 * person picked, and brings the settings up to this build.
 *
 * The app runs only from a workspace the person chose, so a launch with no
 * folder to open opens none: a first launch (`isFirstLaunch`), and one whose
 * folder is lost (`inspectWorkspaceFolder`), which comes back with where it
 * was. Either answers the local id and this computer's folder for it, and
 * setup's folder step places it where the person picks or finds it
 * (`placeWorkspace`). A folder made by a newer build is refused, and nothing
 * else runs for it.
 *
 * A folder lost only because its record is in the cloud is given a moment to
 * download it (`waitForDownload`) and opens as any other once it is here.
 */
export function resolveLaunchWorkspace({
  log,
  packaged,
  pin,
  recordWaitMs = RECORD_DOWNLOAD_WAIT_MS,
  userDataDir,
}: {
  log: LaunchLog;
  /** Whether this is a packaged build (`migrateWorkspaceSettings`). */
  packaged: boolean;
  /** `INSTRUMENT_WORKSPACE` (a registered id or an absolute path), or a test copy's own workspace when it skips setup. */
  pin: string | undefined;
  /** How long a record in the cloud is waited for. */
  recordWaitMs?: number;
  userDataDir: string;
}):
  | { kind: "open"; workspace: ResolvedWorkspace }
  | { kind: "pinned-lost"; lost: LostFolder }
  | { kind: "refused"; refusal: WorkspaceRefusal }
  | Extract<WorkspaceRun, { kind: "unplaced" }> {
  if (pin === undefined && isFirstLaunch(userDataDir)) {
    for (const step of migrateMachineSettings(userDataDir)) {
      log.info(`Settings migration: ${step}`);
    }
    log.info("No workspace yet: setup's first step places it");
    return {
      id: DEFAULT_WORKSPACE_ID,
      kind: "unplaced",
      machineDir: claimUnplacedMachineDir(userDataDir),
    };
  }
  const resolved = resolveWorkspace({ pin, userDataDir });
  for (const problem of resolved.problems) {
    log.warn(problem);
  }
  const { done: moveSteps, workspace } = finishPendingMove({
    userDataDir,
    workspace: resolved.workspace,
  });
  for (const step of moveSteps) {
    log.info(`Workspace move: ${step}`);
  }
  log.info(
    `Workspace ${workspace.id}${workspace.pinned ? " (pinned)" : ""}: ${workspace.path}`,
  );
  let inspected = inspectWorkspaceFolder({ userDataDir, workspace });
  if (
    inspected?.kind === "lost" &&
    inspected.reason === "cloud" &&
    !workspace.pinned
  ) {
    const { here, waitedMs } = waitForDownload(
      path.join(workspaceLayout(workspace.path).dataDir, "workspace.json"),
      { timeoutMs: recordWaitMs },
    );
    log.info(
      `Workspace record in the cloud: ${here ? "downloaded" : "still not here"} after ${waitedMs} ms`,
    );
    if (here) {
      inspected = inspectWorkspaceFolder({ userDataDir, workspace });
    }
  }
  // A pinned run has no setup to find its folder again.
  if (inspected?.kind === "lost" && workspace.pinned) {
    return {
      kind: "pinned-lost",
      lost: { path: workspace.path, reason: inspected.reason },
    };
  }
  if (inspected?.kind === "lost") {
    for (const step of migrateMachineSettings(userDataDir)) {
      log.info(`Settings migration: ${step}`);
    }
    log.warn(
      `Not opening ${workspace.path}: ${inspected.reason}${inspected.code ? ` (${inspected.code})` : ""}; setup asks for it`,
    );
    return {
      id: workspace.id,
      kind: "unplaced",
      lost: { path: workspace.path, reason: inspected.reason },
      machineDir: workspaceMachineDirOf(userDataDir, workspace.id),
    };
  }
  if (inspected?.kind === "newer") {
    log.warn(`Not opening ${workspace.path}: a newer build made it`);
    return { kind: "refused", refusal: inspected };
  }
  if (inspected?.kind === "no-records") {
    log.warn(
      `Opening ${workspace.path} with no .instrument folder in it: it starts as a new workspace`,
    );
    noteOpenedWithoutRecords(workspace.path);
  }
  for (const step of [
    ...migrateMachineSettings(userDataDir),
    ...migrateWorkspaceSettings({
      packaged,
      userDataDir,
      workspace,
    }),
  ]) {
    log.info(`Settings migration: ${step}`);
  }
  return { kind: "open", workspace };
}

/**
 * The second half, after the settings migration: moves what is this
 * computer's own into the workspace's machine folder, cleans that folder
 * up, and settles its work folders, under `home` when one is given
 * (`claimWorkFolders`). Answers the workspace as the process opens it.
 */
export function settleMachineFolders({
  home,
  log,
  userDataDir,
  workspace,
}: {
  home?: string;
  log: LaunchLog;
  userDataDir: string;
  workspace: ResolvedWorkspace;
}): OpenWorkspace {
  // After the settings migration, which brings what predates workspaces into
  // the folder this takes it from.
  const moved = moveMachineData({ userDataDir, workspace });
  for (const step of moved.done) {
    log.info(`Machine data: ${step}`);
  }
  for (const step of cleanUpMachineData({
    machineDir: moved.machineDir,
    userDataDir,
    workspace,
  })) {
    log.info(`Machine cleanup: ${step}`);
  }
  // After the cleanups, and before any store opens: the paths it moves are
  // written into the window's and the browser's stores (`registerAppStoredPaths`).
  const work = settleWorkFolders({
    home,
    machineDir: moved.machineDir,
    userDataDir,
    workspace,
  });
  for (const step of work.done) {
    log.info(`Work folders: ${step}`);
  }
  return {
    ...workspace,
    machineDir: moved.machineDir,
    workFoldersDir: work.workFoldersDir,
  };
}
