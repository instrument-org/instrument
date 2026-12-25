import {
  noteChatsLeftBehind,
  noteStartedOver,
} from "@/electron-main/lib/notices";
import { isQuitUnderWay } from "@/electron-main/lib/quit";
import {
  type ChatRecordsSplit,
  type CopierClient,
  chatsOnDatabaseAlone,
  type DeviceId,
  FILES_FOLDER_NAME,
  type FolderMoved,
  fromWireError,
  settleDrafts,
  WORKSPACE_LAYOUT_VERSION,
} from "@instrument-org/workspace/electron";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import { app } from "electron";
import path from "node:path";

import { rewriteAppStoredPaths } from "./app-stored-paths";
import { timeBootStep } from "./boot-timing";
import { captureServerException } from "./capture-server-exception";
import { convertChatRecords } from "./convert-chat-records";
import { logger } from "./electron-logger";
import {
  getUserDataDir,
  workspaceMachineDir,
  workspaceWorkFoldersDir,
} from "./get-workspace-folder";
import { withQuitReason } from "./quit-reasons";
import {
  hostClient,
  hostControl,
  runEndedUnder,
  withholdChats,
  withholdChatsFromNextRuns,
} from "./workspace-host-client";
import { getOpenedWithoutRecords } from "./workspace-run";
import {
  unchosenOutputFolder,
  readWorkspaceIdentity,
  readWorkspaceIdentityToChange,
  WORKSPACE_FORMAT_VERSION,
  workspaceLayoutMarks,
  writeWorkspaceIdentity,
} from "./workspaces";

/**
 * The launch's upgrades of the workspace folder, in order, before the
 * copier starts and the workspace with it: what earlier builds left is
 * brought into the shape this build reads, every chat is put on its
 * records, and the person's own folders come out of `.instrument/`. None
 * opens a synced store, which only the local copy the copier keeps has: what
 * a step here has for one is held in the machine folder for
 * `upgradeWorkspaceStores`. Reads the workspace the launch resolved
 * (`placeRun`) for its machine and work folders. Each step is idempotent
 * and none blocks the launch. A step known to have work runs with the
 * update on the quit's list of reasons (`whileUpdating`); one that only
 * looks and finds its work done runs without it. A run of the host that
 * ends under one is thrown on, for `againOnNextRun` to make them all again
 * on the next run. A quit approved while they run ends them between steps
 * (`isQuitUnderWay`), its teardown stopping the host they ask: the steps
 * left wait for the next launch, and none is reported.
 */
export async function upgradeWorkspace({
  deviceId,
  inAppData,
  rootDir,
}: {
  deviceId: DeviceId;
  /**
   * Whether the workspace is in the app's own data, where 1.x and the 2.0
   * betas kept every workspace; the layout upgrade runs only there.
   */
  inAppData: boolean;
  rootDir: string;
}): Promise<void> {
  // What the steps over every chat below have already done for good, read
  // before any of them runs. Once a launch has put every chat on its records
  // and carried every `settings.json`, the next launches read no chat's
  // folder for them, unless the layout sweep made chats from 1.x tasks.
  const settled = settledChats(rootDir);
  if (isQuitUnderWay()) {
    return;
  }

  // Which database a chat opens is settled for every workspace, before
  // anything reads one: a chat whose own store holds none of its conversation
  // opens empty while the whole of it sits in the file beside it, and nothing
  // else names them. The launch names them again once it has moved the app's
  // folders in, where a chat an earlier build left at the workspace's top
  // level is not in its place yet when this runs. A workspace whose every
  // chat is on its records has no database left to name.
  if (!settled.records) {
    await whileUpdating(() => nameChatDatabases(rootDir));
  }

  const startedOver = getOpenedWithoutRecords();
  if (startedOver !== undefined) {
    noteStartedOver(startedOver);
  }

  // Whether a build before this one kept permission settings here is read
  // before the steps below, which write them.
  if (isQuitUnderWay()) {
    return;
  }
  await markProjectFoldersSeen();
  let layoutSettled = true;
  let swept = false;
  // The layout upgrade brings what 1.x and the 2.0 betas left into the shape
  // this build reads. It runs only on a workspace in the app's own data,
  // where those builds kept every workspace: a folder the person picked was
  // never one, its top level is theirs, and a workspace moved there had its
  // upgrades finished first.
  if (isQuitUnderWay()) {
    return;
  }
  if (inAppData) {
    const upgradeLayout = () => upgradeAppDataLayout(rootDir);
    ({ settled: layoutSettled, swept } = await (layoutUpgraded(rootDir)
      ? upgradeLayout()
      : whileUpdating(upgradeLayout)));
  } else {
    logger.info(
      "Workspace layout migration: none for a folder the person picked",
    );
  }
  if (isQuitUnderWay()) {
    return;
  }
  await timeBootStep("upgrade.workspaceDatabase", () =>
    upgradeWorkspaceDatabase(rootDir),
  );
  // Before the workspace starts, which puts in place the writer every write
  // to a chat's store appends through: a chat whose conversation is still in
  // its `chat.db` has to be on its records before one can reach them.
  if (isQuitUnderWay()) {
    return;
  }
  if (settled.records && !swept) {
    await withholdChats([]);
  } else {
    await whileUpdating(() =>
      timeBootStep("upgrade.convertChatDatabases", () =>
        convertChatDatabases(deviceId, rootDir),
      ),
    );
  }
  // Then what each chat's `settings.json` held goes where this build keeps
  // it, from the records just converted, before anything reads a chat.
  if (isQuitUnderWay()) {
    return;
  }
  if (!settled.settings || swept) {
    await whileUpdating(() =>
      timeBootStep("upgrade.convertChatSettings", () =>
        convertChatSettings(deviceId, rootDir),
      ),
    );
  }
  // A folder of the six under another case (`skills/`, which a build before
  // kept there) is the one each step below finds under the app's name on a
  // file system that reads both as one, so it takes that name first. Not
  // while the layout upgrade still has a folder to move in: it finds `chats/`
  // and `projects/` by the lowercase names earlier builds wrote, and one
  // renamed here is one it never finds again.
  if (isQuitUnderWay()) {
    return;
  }
  if (layoutSettled) {
    for (const step of await hostControl().bootMigrations.settleKeyFolderCase({
      rootDir,
    })) {
      logger.info(`Folder case: ${step}`);
    }
  } else {
    logger.warn(
      "Folder case: left as it is until the layout upgrade has moved every folder",
    );
  }
  // The person's own folders come out of `.instrument/` before anything
  // reads one of them.
  if (isQuitUnderWay()) {
    return;
  }
  await moveFolderOut("Memory", () =>
    hostControl().bootMigrations.moveMemoriesToFolder({ rootDir }),
  );
  if (isQuitUnderWay()) {
    return;
  }
  await moveFolderOut("Skills", () =>
    hostControl().bootMigrations.moveSkillsToFolder({ rootDir }),
  );
  if (isQuitUnderWay()) {
    return;
  }
  await moveFolderOut("Projects", () =>
    hostControl().bootMigrations.moveProjectsToFolder({ rootDir }),
  );
  // And the drafts come into `.instrument/drafts/`, in this build's shape.
  if (isQuitUnderWay()) {
    return;
  }
  await timeBootStep("upgrade.moveDraftsIn", () => moveDraftsIn(rootDir));
  // Last, the guide for another coding agent opened in the workspace, once
  // `.instrument/` is in this build's shape.
  if (isQuitUnderWay()) {
    return;
  }
  await timeBootStep("upgrade.writeDataDirReadme", () => writeGuide(rootDir));
}

/**
 * Runs a step that has work to do with the update of the workspace folder
 * on the quit's list of reasons, so a quit asked meanwhile says so.
 */
function whileUpdating<T>(step: () => Promise<T>): Promise<T> {
  return withQuitReason({ kind: "updating" }, step);
}

/**
 * Whether the layout upgrade has finished a sweep at this build's version,
 * as its marks in `workspace.json` say (`migrateWorkspaceLayout`), when it
 * only reads them.
 */
function layoutUpgraded(rootDir: string): boolean {
  const { layoutVersion, legacyProjectsMigrated } =
    workspaceLayoutMarks(rootDir).read();
  return (
    legacyProjectsMigrated === true &&
    layoutVersion === WORKSPACE_LAYOUT_VERSION
  );
}

/**
 * Leaves the launch's upgrades to the next launch where a second run of the
 * host ended under them: the chats whose conversation is in `chat.db` alone,
 * read from their files in main since no run can be asked, are kept out of
 * the chat list of the runs to come, and Help says how many, as a
 * conversion that left them does (`convertChatDatabases`).
 */
export async function leaveUpgradesToNextLaunch({
  deviceId,
  rootDir,
}: {
  deviceId: DeviceId;
  rootDir: string;
}): Promise<void> {
  const folders = (
    await chatsOnDatabaseAlone(workspaceLayout(rootDir).chatsDir, deviceId)
  ).map((dir) => path.basename(dir));
  withholdChatsFromNextRuns(folders);
  noteChatsLeftBehind(folders.length);
}

/**
 * Reports a step's failure, except under a quit approved while it ran, whose
 * teardown stops the host the step was asking: the next launch makes the
 * step again. A run of the host that ended under the step otherwise
 * (`runEndedUnder`) is thrown on, for the caller to make the steps again on
 * the next run (`againOnNextRun`).
 */
function captureStepFailure(error: unknown) {
  if (isQuitUnderWay()) {
    return;
  }
  if (runEndedUnder(error)) {
    throw error;
  }
  captureServerException(error);
}

/**
 * Write `.instrument/README.md` where it differs from this build's guide.
 * A failure must not block boot.
 */
async function writeGuide(rootDir: string) {
  try {
    if (await hostControl().bootMigrations.writeDataDirReadme({ rootDir })) {
      logger.info("Wrote the workspace guide in .instrument/README.md");
    }
  } catch (error) {
    captureStepFailure(error);
  }
}

async function upgradeWorkspaceDatabase(rootDir: string) {
  try {
    const settled = await hostControl().bootMigrations.settleWorkspaceDb({
      machineDir: workspaceMachineDir(),
      rootDir,
    });
    for (const step of settled.done) {
      logger.info(`Workspace database: ${step}`);
    }
    if (settled.failed > 0) {
      logger.warn(
        `Left ${settled.failed} workspace database step${settled.failed === 1 ? "" : "s"} for the next boot`,
      );
    }
  } catch (error) {
    captureStepFailure(error);
  }
}

/**
 * Give each chat the database that holds its conversation, before the
 * workspace opens one. Runs for every workspace, a folder the person picked
 * included, where the rest of the upgrade runs only on one in the app's own
 * data. Idempotent; a failure must not block boot.
 */
async function nameChatDatabases(rootDir: string) {
  try {
    reportChatRecords(
      await hostControl().bootMigrations.renameChatDatabases({ rootDir }),
    );
  } catch (error) {
    captureStepFailure(error);
  }
}

/**
 * Which of the steps over every chat a launch before this one finished for
 * the whole workspace, as `workspace.json` says. A chat folder with a
 * `chat.db` or a `settings.json` that comes back afterwards (put back from
 * the Trash or a backup) is left as it is: no build that opens a workspace
 * at this format writes either. A file that cannot be read reads as nothing
 * finished, so the steps run.
 */
function settledChats(rootDir: string): {
  records: boolean;
  settings: boolean;
} {
  const identity = readWorkspaceIdentity(rootDir);
  const records =
    identity.chatRecordsConverted === true &&
    identity.formatVersion >= WORKSPACE_FORMAT_VERSION;
  return {
    records,
    settings: records && identity.chatSettingsConverted === true,
  };
}

/** What naming a chat's database, or splitting its records, did. */
function reportChatRecords(records: ChatRecordsSplit) {
  logDone("Chat records", records.done);
  if (records.failed > 0) {
    logger.warn(
      `Left ${records.failed} chat entr${records.failed === 1 ? "y" : "ies"} to move on the next boot`,
    );
  }
}

/**
 * Says how many steps an upgrade took, naming only the ones that went wrong. A
 * chat's id spells out its title and the log goes out with every report, so
 * a launch that converts hundreds of chats would otherwise send each one's
 * name; a step that left something behind is still said whole, since that
 * is the line a fix needs.
 */
function logDone(area: string, done: readonly string[]) {
  const problems = done.filter((step) => /^left |\bcould not\b/.test(step));
  const moved = done.length - problems.length;
  if (moved > 0) {
    logger.info(`${area}: ${moved} step${moved === 1 ? "" : "s"} done`);
  }
  for (const step of problems) {
    logger.info(`${area}: ${step}`);
  }
}

/**
 * Bring the folders granted under each project out of its `AGENTS.md` and
 * into this computer's permission settings, once per computer. A failure must
 * not block boot; one before the settings are written is tried again next
 * launch.
 */
async function markProjectFoldersSeen() {
  try {
    await hostControl().bootMigrations.markedWhereNoSettings({
      machineDir: workspaceMachineDir(),
    });
  } catch (error) {
    captureStepFailure(error);
  }
}

/**
 * Whether this computer has turned the projects in `Projects/` into records
 * over their folders. One that cannot tell reads as not yet, so the steps
 * run, each of which is idempotent.
 */
async function adoptedProjectFolders(): Promise<boolean> {
  try {
    return await storeSteps().projectFoldersAdopted({
      machineDir: workspaceMachineDir(),
    });
  } catch (error) {
    captureStepFailure(error);
    return false;
  }
}

/**
 * The boot migrations of the started run, which the steps over the synced
 * stores are made on: the run's start installs the copier they open their
 * stores on, and before it a run has none to open them on.
 */
function storeSteps(): ReturnType<typeof hostControl>["bootMigrations"] {
  return hostClient().internal.control.bootMigrations;
}

/**
 * The launch's steps over the synced stores, in order, once the copier is
 * installed and has looked through the workspace folder, each on the
 * started run (`storeSteps`): what earlier builds kept in files, and what
 * `upgradeWorkspace` held for a store, goes into the projects store. Each
 * opens its stores on the local copy, which then has every device's lines
 * the workspace folder had: the first look on a first launch can take as long as
 * the folder takes to download, and a step that ran on an empty local copy
 * would write over what another device already did. So none of them holds
 * up the launch: the app runs from the start without them, a project
 * reading as an earlier build left it until its step is done, as on a
 * computer another device's changes have yet to reach. Each step is
 * idempotent, and a failure leaves its work for the next launch, except a
 * run of the host ending under one, which is thrown on as `upgradeWorkspace`
 * throws it. The steps over the projects a computer has yet to adopt run
 * with the update on the quit's list of reasons, as `upgradeWorkspace`'s
 * steps with work do. A quit approved while they run ends them between
 * steps, unreported, as it does `upgradeWorkspace`.
 */
export async function upgradeWorkspaceStores({
  deviceId,
  records,
  rootDir,
}: {
  deviceId: DeviceId;
  records: Pick<CopierClient, "lookedOnce">;
  rootDir: string;
}): Promise<void> {
  await records.lookedOnce();
  if (isQuitUnderWay()) {
    return;
  }
  // The 1.x projects the layout sweep filed chats under become projects
  // before anything reads the projects.
  await makeLegacyProjects(deviceId, rootDir);
  if (isQuitUnderWay()) {
    return;
  }
  // The steps below read every folder in `Projects/` as a project, as builds
  // before 3.0 did, and write its `.instrument-project`, so they run only
  // until this computer has adopted those folders as records.
  const adopted = await adoptedProjectFolders();
  if (!adopted) {
    if (isQuitUnderWay()) {
      return;
    }
    // Each project's files become what this build reads, which is its own
    // step: the folder moved whatever was inside it, and one already
    // converted is left alone.
    await whileUpdating(() => convertProjectFiles(deviceId, rootDir));
    if (isQuitUnderWay()) {
      return;
    }
    // The folders an earlier build granted in a project's file come onto
    // this computer's permission settings.
    await whileUpdating(() => moveProjectFolderGrants(deviceId, rootDir));
  }
  if (isQuitUnderWay()) {
    return;
  }
  // Then each project becomes a record naming its folder, with this
  // computer's list of its folders, and its `.instrument-project` goes. On a
  // computer that has adopted them, only a folder that still has a marker is
  // read, and the step costs a listing of `Projects/` where none has one.
  const adoptFolders = () => adoptProjects(deviceId, rootDir);
  await (adopted ? adoptFolders() : whileUpdating(adoptFolders));
  if (isQuitUnderWay()) {
    return;
  }
  // Last, over every record the steps above wrote.
  await giveBackProjectNames(deviceId, rootDir);
}

/**
 * Make each 1.x project the layout sweep held into a project. A failure must
 * not block anything, and the next launch tries again.
 */
async function makeLegacyProjects(deviceId: DeviceId, rootDir: string) {
  try {
    const { left, made } = await storeSteps().makeHeldLegacyProjects({
      machineDir: workspaceMachineDir(),
      place: { device: deviceId, rootDir },
    });
    if (made > 0) {
      logger.info(`Projects: made ${made} project(s) from 1.x projects`);
    }
    if (left > 0) {
      logger.warn(
        `Projects: left ${left} 1.x project(s) for the next launch to make`,
      );
    }
  } catch (error) {
    captureStepFailure(error);
  }
}

/**
 * Give every project a name and its folder in its record, list its folders
 * on this computer, and take each `.instrument-project` away, once per
 * computer and again while a folder still has one. A failure must not
 * block anything, and the next launch tries again.
 */
async function adoptProjects(deviceId: DeviceId, rootDir: string) {
  try {
    const adopted = await storeSteps().adoptProjectFolders({
      machineDir: workspaceMachineDir(),
      place: { device: deviceId, rootDir },
    });
    logDone("Projects", adopted.done);
    for (const each of adopted.left) {
      logger.warn(`Projects: left ${each.where} as it was: ${each.reason}`);
    }
  } catch (error) {
    captureStepFailure(error);
  }
}

/**
 * Give back the name of any project a build before 3.0 wrote over, which
 * one on another computer can do at any time, so every launch. A failure
 * must not block anything, and the next launch tries again.
 */
async function giveBackProjectNames(
  deviceId: DeviceId,
  rootDir: string,
): Promise<void> {
  try {
    const { restored } = await storeSteps().restoreProjectNames({
      device: deviceId,
      rootDir,
    });
    if (restored.length > 0) {
      logger.info(
        `Projects: gave back the name a build before 3.0 wrote over to ${restored.join(", ")}`,
      );
    }
  } catch (error) {
    captureStepFailure(error);
  }
}

async function moveProjectFolderGrants(deviceId: DeviceId, rootDir: string) {
  try {
    const { moved } = await storeSteps().moveProjectFolders({
      machineDir: workspaceMachineDir(),
      place: { device: deviceId, rootDir },
    });
    if (moved > 0) {
      logger.info(
        `Project folders: moved ${moved} project${moved === 1 ? "" : "s"}' folders onto this computer's settings`,
      );
    }
  } catch (error) {
    captureStepFailure(error);
  }
}

/**
 * Put every chat on its records before anything opens one, and set the
 * database each was converted from aside on this computer. Runs after the
 * databases are named, so a chat whose conversation is in the file beside
 * its own store converts from the one that holds it. Idempotent, and a chat
 * it could not convert keeps its database and is said back; a failure must
 * not block boot.
 */
async function convertChatDatabases(deviceId: DeviceId, rootDir: string) {
  try {
    const converted = await convertChatRecords({
      appVersion: app.getVersion(),
      deviceId,
      machineDir: workspaceMachineDir(),
      rootDir,
    });
    logDone("Chat records", converted.done);
    for (const { reason, where } of converted.left) {
      logger.warn(
        `Chat records: left ${where} on its database and will try again next launch: ${reason}`,
      );
    }
    // A chat whose conversation sits in the database alone would open with
    // nothing in it, and a message sent there would keep every later launch
    // from converting it, so it stays out of the list until one does, and
    // Help says so rather than leaving the person to wonder where it
    // went.
    await withholdChats(converted.onDatabaseAlone);
    noteChatsLeftBehind(converted.left.length);
  } catch (error) {
    captureStepFailure(error);
    if (!isQuitUnderWay()) {
      await withholdChats([]);
    }
  }
}

/**
 * Carry what each chat's `settings.json` held to where this build keeps it.
 * Runs after the database converter, since a chat's settings land on its
 * records; a chat still on its database keeps its file for the next launch.
 * Idempotent, and a failure must not block boot.
 */
async function convertChatSettings(deviceId: DeviceId, rootDir: string) {
  try {
    const converted =
      await hostControl().bootMigrations.convertChatSettingsFiles({
        chatsDir: workspaceLayout(rootDir).chatsDir,
        deviceId,
        machineDir: workspaceMachineDir(),
      });
    logDone("Chat settings", converted.done);
    for (const { reason, where } of converted.left) {
      logger.warn(
        `Chat settings: left ${where} for the next launch: ${reason}`,
      );
    }
    if (converted.left.length === 0) {
      markChatSettingsConverted(rootDir);
    }
  } catch (error) {
    captureStepFailure(error);
  }
}

/**
 * Says in `workspace.json` that no chat has a `settings.json` left, once
 * every chat is on its records too, so later launches skip reading every
 * chat's folder for one. Written once.
 */
function markChatSettingsConverted(rootDir: string) {
  const identity = readWorkspaceIdentityToChange(rootDir);
  if (
    identity.chatRecordsConverted !== true ||
    identity.chatSettingsConverted === true
  ) {
    return;
  }
  writeWorkspaceIdentity(rootDir, {
    ...identity,
    chatSettingsConverted: true,
  });
}

/**
 * Move the drafts a build before kept in the top-level `Drafts/` into
 * `.instrument/drafts/`, and convert the ones an early beta left there in its
 * own shape. Idempotent; a failure must not block boot.
 */
async function moveDraftsIn(rootDir: string) {
  try {
    const { converted, movedIn } = await settleDrafts({
      machineDir: workspaceMachineDir(),
      rootDir,
    });
    for (const moved of [movedIn, converted]) {
      for (const step of moved.done) {
        logger.info(`Drafts: ${step}`);
      }
      for (const { reason, where } of moved.left) {
        logger.warn(`Drafts: left ${where} where it is: ${reason}`);
      }
    }
  } catch (error) {
    captureStepFailure(error);
  }
}

/**
 * Move the memories an earlier build hid in the workspace's `.instrument/`
 * out to `Memory/`, where the person can read and edit them. Runs for every
 * workspace, since every build so far hid them wherever the workspace was
 * kept. Idempotent, and a workspace that already holds `Memory/` is left
 * alone; a failure must not block boot.
 */
async function moveFolderOut(what: string, move: () => Promise<FolderMoved>) {
  try {
    const moved = await timeBootStep(`upgrade.move${what}`, move);
    switch (moved.kind) {
      case "already-there":
        logger.warn(
          `${what}: left ${moved.left} hidden, since ${moved.where} already has one of each name`,
        );
        break;
      case "failed":
        logger.warn(
          `${what}: left where it was, and the next launch tries again: ${moved.error}`,
        );
        break;
      case "moved":
        logger.info(
          `${what}: moved ${moved.count} to ${moved.where}${moved.left > 0 ? `, and left ${moved.left} hidden` : ""}`,
        );
        break;
      case "none":
        break;
    }
  } catch (error) {
    captureStepFailure(error);
  }
}

/**
 * Turn each project's hidden settings and instructions into its record and
 * the `AGENTS.md` a person reads and edits. Runs after the folder itself is
 * out, for every workspace, since every build so far wrote the two files.
 * Idempotent, and a project that already has its file is left alone; a
 * failure must not block boot.
 */
async function convertProjectFiles(deviceId: DeviceId, rootDir: string) {
  try {
    logProjectSteps(
      await storeSteps().convertProjectsToProjectFiles({
        device: deviceId,
        rootDir,
      }),
    );
  } catch (error) {
    captureStepFailure(error);
  }
}

function logProjectSteps({
  done,
  left,
}: {
  done: string[];
  left: { reason: string; where: string }[];
}) {
  for (const line of done) {
    logger.info(`Projects: ${line}`);
  }
  for (const each of left) {
    logger.warn(
      `Projects: left ${each.where} as it was, and the next launch tries again: ${each.reason}`,
    );
  }
}

/**
 * Move the app's folders into the workspace's `.instrument/`, normalize the
 * on-disk layout of any legacy tasks, and take each chat's work out of its
 * records, before the workspace reads them. Idempotent; a failure must not
 * block boot. Says whether every app folder is where this build reads it
 * (`settled`), which is false when a move was left for the next boot or the
 * upgrade threw, and whether the sweep ran (`swept`), which can make chats
 * from 1.x tasks that the steps over every chat have yet to convert.
 */
async function upgradeAppDataLayout(
  rootDir: string,
): Promise<{ settled: boolean; swept: boolean }> {
  try {
    const migrationStartedAt = performance.now();
    // Each mark it writes is kept as its step finishes, through main's
    // `layoutMarks` service.
    const machineDir = workspaceMachineDir();
    const migrated = await hostControl().bootMigrations.migrateWorkspaceLayout({
      machineDir,
      filesDir: path.join(
        unchosenOutputFolder(getUserDataDir()),
        FILES_FOLDER_NAME,
      ),
      marks: workspaceLayoutMarks(rootDir).read(),
      rootDir,
      workFoldersDir: workspaceWorkFoldersDir(),
    });
    for (const step of rewriteAppStoredPaths({
      machineDir,
      moves: migrated.moved,
    })) {
      logger.info(`App folders: ${step}`);
    }
    if ("failed" in migrated) {
      throw fromWireError(migrated.failed);
    }
    const { migration } = migrated;
    logger.info(
      `Workspace layout migration: ${Math.round(performance.now() - migrationStartedAt)}ms`,
    );
    for (const step of migration.appFolders.done) {
      logger.info(`App folders: ${step}`);
    }
    if (migration.appFolders.failed > 0) {
      logger.warn(
        `Left ${migration.appFolders.failed} app folder entr${migration.appFolders.failed === 1 ? "y" : "ies"} to move on the next boot`,
      );
    }
    if (migration.movedTaskCount > 0) {
      logger.info(`Migrated ${migration.movedTaskCount} task(s) to tasks/`);
    }
    if (migration.legacyTasks.adoptedCount > 0) {
      logger.info(
        `Made ${migration.legacyTasks.adoptedCount} earlier task(s) into chats, and set aside ${migration.legacyTasks.emptyCount} empty one(s)`,
      );
    }
    if (migration.legacyTasks.leftOver > 0) {
      logger.warn(
        `Left ${migration.legacyTasks.leftOver} earlier task(s) or project(s) to move on the next boot`,
      );
    }
    for (const task of migration.legacyTasks.unreadable) {
      logger.warn(
        `Left the earlier task in ${task} where it is: its database could not be read`,
      );
    }
    reportChatRecords(migration.chatRecords);
    if (migration.removedBrowserProfileCloneCount > 0) {
      logger.info(
        `Deleted ${migration.removedBrowserProfileCloneCount} leftover browser profile clone(s)`,
      );
    }
    if (migration.conflictedTaskIds.length > 0) {
      // A legacy task was abandoned because tasks/<id> already exists. The
      // marker means this won't retry, so the leftover copy lingers in
      // projects/ -- surface it.
      logger.warn(
        "Workspace layout migration left legacy task copies in projects/ (id already exists under tasks/)",
        { conflictedTaskIds: migration.conflictedTaskIds },
      );
    }
    return {
      settled: migration.appFolders.failed === 0,
      swept: migration.swept,
    };
  } catch (error) {
    captureStepFailure(error);
    // How far it got is unknown, so the steps over every chat run.
    return { settled: false, swept: true };
  }
}
