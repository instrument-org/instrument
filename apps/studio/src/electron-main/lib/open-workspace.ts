import { type LostFolder } from "@/shared/setup";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import path from "node:path";

import { removeStaleInstallScripts } from "./stale-install-scripts";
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
  isOldShape,
  markNewWorkspace,
  type OpenWorkspace,
  readWorkspaceIdentity,
  type ResolvedWorkspace,
  resolveWorkspace,
  settleWorkspace,
  workspaceMachineDirOf,
  writeJsonAtomic,
} from "@instrument-org/workspace/launch";

/**
 * How long the launch waits, with no window up yet, for a workspace's record
 * a cloud service keeps by name only. The record is a few hundred bytes, so
 * a service that is answering has it here well within this.
 */
const RECORD_DOWNLOAD_WAIT_MS = 2000;

/**
 * In a machine folder, what tells the builds that take this computer's own
 * data out of a 1.x or 2.0 beta workspace (3.1.17 and before) that the move
 * is yet to finish: they then put what they move over what is in the machine
 * folder, which is only the defaults this build's stores wrote.
 */
const MOVE_UNFINISHED_MARKER = ".move-unfinished";

/** Where the launch steps say what they did. */
interface LaunchLog {
  info: (message: string) => void;
  warn: (message: string) => void;
}

/**
 * The first half of opening a workspace at launch, before any store opens:
 * settles which workspace this process runs, and makes a move to a folder
 * the person picked.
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
  pin,
  recordWaitMs = RECORD_DOWNLOAD_WAIT_MS,
  userDataDir,
}: {
  log: LaunchLog;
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
    log.info("No workspace yet: setup's first step places it");
    return {
      id: DEFAULT_WORKSPACE_ID,
      kind: "unplaced",
      machineDir: claimUnplacedMachineDir(userDataDir, (message) => {
        log.info(message);
      }),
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
  settleShape({ log, userDataDir, workspace });
  return { kind: "open", workspace };
}

/**
 * Settles what the workspace's record says of its shape before anything
 * opens it: a folder with nothing of the app's in it becomes a workspace in
 * this one (`markNewWorkspace`), and one that 1.x or a 2.0 beta left is
 * opened as it is, unmarked, which the log says.
 */
export function settleShape({
  log,
  userDataDir,
  workspace,
}: {
  log: LaunchLog;
  userDataDir: string;
  workspace: ResolvedWorkspace;
}): void {
  try {
    if (markNewWorkspace({ userDataDir, workspace })) {
      log.info(`Made ${workspace.path} a workspace`);
    }
  } catch (error) {
    log.warn(`Could not read ${workspace.path} to mark it: ${String(error)}`);
  }
  if (isOldShape(workspace.path)) {
    log.warn(
      `${workspace.path} is as a build before 2.0 left it: leaving what is in it alone`,
    );
  }
}

/**
 * The second half: settles the workspace's machine folder and its work
 * folders, under `home` when one is given (`claimWorkFolders`). Answers the
 * workspace as the process opens it.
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
  let machineDir = workspaceMachineDirOf(userDataDir, workspace.id);
  try {
    machineDir = settleWorkspace({
      log: (message) => {
        log.info(message);
      },
      userDataDir,
      workspace,
    });
    if (
      isOldShape(workspace.path) &&
      readWorkspaceIdentity(workspace.path).formatVersion === 0
    ) {
      // oxlint-disable-next-line studio/no-sync-write -- once per launch, in the machine folder on local disk, before any window
      writeJsonAtomic(path.join(machineDir, MOVE_UNFINISHED_MARKER), {
        pid: process.pid,
      });
    }
  } catch (error) {
    // The folder is named by the local id either way; what failed is
    // recording whose it is, which the next launch does.
    log.warn(`Could not settle the workspace's id: ${String(error)}`);
  }
  for (const script of removeStaleInstallScripts(userDataDir)) {
    log.info(`Removed ${script}, left by an update that never finished`);
  }
  // Before any store opens: the paths it moves are written into the window's
  // and the browser's stores (`registerAppStoredPaths`).
  const work = settleWorkFolders({
    home,
    machineDir,
    userDataDir,
    workspace,
  });
  for (const step of work.done) {
    log.info(`Work folders: ${step}`);
  }
  return {
    ...workspace,
    machineDir,
    workFoldersDir: work.workFoldersDir,
  };
}
