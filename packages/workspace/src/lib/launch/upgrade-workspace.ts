import path from "node:path";

import { FILES_FOLDER_NAME } from "../../constants";
import { type DeviceId } from "../../schemas/device-id";
import { fromWireError } from "../bash-worker/protocol";
import type { settleDrafts } from "../drafts/boot";
import { WORKSPACE_LAYOUT_VERSION } from "../layout-marks";
import { type FolderMoved } from "../move-out-of-data-dir";
import { type PathMove } from "../rewrite-stored-paths";
import { type ChatRecordsSplit } from "../split-chat-records";
import type { HostClient } from "../workspace-host/host-router";
import { workspaceLayout } from "../workspace-layout";
import { convertChatRecords } from "./convert-chat-records";
import {
  readWorkspaceIdentity,
  readWorkspaceIdentityToChange,
  unchosenOutputFolder,
  WORKSPACE_FORMAT_VERSION,
  workspaceLayoutMarks,
  writeWorkspaceIdentity,
} from "./workspaces";

/**
 * The workspace's boot migrations, as its host serves them
 * (`internal.control.bootMigrations`): the steps the launch's upgrades run,
 * each in the host, in the order this module gives.
 */
export type BootMigrations =
  HostClient["internal"]["control"]["bootMigrations"];

/** Where a launch's upgrade steps say what they did. */
interface UpgradeLog {
  info: (message: string) => void;
  warn: (message: string, ...detail: unknown[]) => void;
}

/**
 * What the launch's upgrades run with: the workspace and this computer's
 * folders for it, the device the launch writes as, the host's boot
 * migrations, and the steps that are the process's own, which it passes in:
 * the drafts (`settleDrafts`, made by the drafts' one writer), what it keeps
 * of the chats withheld from the list, the stores of its own that hold
 * paths, its notices, its log, its reporter, its quit and the timing of
 * each step. The same for every process that starts the workspace.
 */
export interface LaunchUpgrades {
  appVersion: string;
  /** Reports what a step threw; no step stops the launch. */
  capture: (error: unknown) => void;
  deviceId: DeviceId;
  log: UpgradeLog;
  /** The workspace's machine folder (`workspaceMachineDirOf`). */
  machineDir: string;
  migrations: BootMigrations;
  /** Told how many chats the conversion left on their database. */
  noteChatsLeftBehind: (count: number) => void;
  /** Told the folder this launch opened with no records in it, where it did. */
  noteStartedOver: (dir: string) => void;
  /** The folder this launch opened with no `.instrument/` in it, if any. */
  openedWithoutRecords: string | undefined;
  /**
   * Whether a quit was approved while the steps run, whose teardown stops
   * the host they ask: the steps end between steps, unreported, and the
   * ones left wait for the next launch.
   */
  quitUnderWay: () => boolean;
  /**
   * Writes the paths the layout upgrade moved into the stores the process
   * keeps itself, answering a line for the log per store written.
   */
  rewriteStoredPaths: (moved: {
    machineDir: string;
    moves: readonly PathMove[];
  }) => readonly string[];
  rootDir: string;
  /**
   * Whether `error` is the host's run ending under a step, which is thrown
   * on rather than reported, for the caller to make the steps again on the
   * next run.
   */
  runEndedUnder: (error: unknown) => boolean;
  /** Moves and converts the drafts, as `settleDrafts` does. */
  settleDrafts: typeof settleDrafts;
  /** Runs one step, timed as the boot step `name`. */
  timeStep: <T>(name: string, step: () => Promise<T>) => Promise<T>;
  /** This computer's folder for every workspace (Electron's userData). */
  userDataDir: string;
  /**
   * Runs a step known to have work with the update of the workspace folder
   * on the process's list of reasons a quit asks about.
   */
  whileUpdating: <T>(step: () => Promise<T>) => Promise<T>;
  /**
   * Keeps the chat folders named out of the chat list, through
   * `migrations.withholdChats`, with whatever the process keeps of them.
   */
  withholdChats: (folders: string[]) => Promise<void>;
  /** Where the workspace's chats work on this computer (`claimWorkFolders`). */
  workFoldersDir: string;
}

/**
 * The launch's upgrades of the workspace folder, in order, before the
 * copier starts and the workspace with it: what earlier builds left is
 * brought into the shape this build reads, every chat is put on its
 * records, and the person's own folders come out of `.instrument/`. None
 * opens a synced store, which only the local copy the copier keeps has: what
 * a step here has for one is held in the machine folder for
 * `upgradeWorkspaceStores`. Each step is idempotent and none blocks the
 * launch. Every process that starts the workspace makes them in this
 * order, each step in the workspace's host (`migrations`), the process's
 * own given in `launch`. A step known to have work runs with the update on
 * the quit's list of reasons (`whileUpdating`); one that only looks and
 * finds its work done runs without it. A run of the host that ends under
 * one is thrown on (`runEndedUnder`), for the caller to make them all again
 * on the next run. A quit approved while they run ends them between steps
 * (`quitUnderWay`), its teardown stopping the host they ask: the steps left
 * wait for the next launch, or for the caller to make them all again where
 * the quit is taken back, and none is reported.
 */
export async function upgradeWorkspace({
  inAppData,
  ...launch
}: LaunchUpgrades & {
  /**
   * Whether the workspace is in the app's own data, where 1.x and the 2.0
   * betas kept every workspace; the layout upgrade runs only there.
   */
  inAppData: boolean;
}): Promise<void> {
  const { rootDir } = launch;
  // What the steps over every chat below have already done for good, read
  // before any of them runs. Once a launch has put every chat on its records
  // and carried every `settings.json`, the next launches read no chat's
  // folder for them, unless the layout sweep made chats from 1.x tasks.
  const settled = settledChats(rootDir);
  if (launch.quitUnderWay()) {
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
    await launch.whileUpdating(() => nameChatDatabases(launch));
  }

  if (launch.openedWithoutRecords !== undefined) {
    launch.noteStartedOver(launch.openedWithoutRecords);
  }

  // Whether a build before this one kept permission settings here is read
  // before the steps below, which write them.
  if (launch.quitUnderWay()) {
    return;
  }
  await markProjectFoldersSeen(launch);
  let layoutSettled = true;
  let swept = false;
  // The layout upgrade brings what 1.x and the 2.0 betas left into the shape
  // this build reads. It runs only on a workspace in the app's own data,
  // where those builds kept every workspace: a folder the person picked was
  // never one, its top level is theirs, and a workspace moved there had its
  // upgrades finished first.
  if (launch.quitUnderWay()) {
    return;
  }
  if (inAppData) {
    const upgradeLayout = () => upgradeAppDataLayout(launch);
    ({ settled: layoutSettled, swept } = await (layoutUpgraded(rootDir)
      ? upgradeLayout()
      : launch.whileUpdating(upgradeLayout)));
  } else {
    launch.log.info(
      "Workspace layout migration: none for a folder the person picked",
    );
  }
  if (launch.quitUnderWay()) {
    return;
  }
  await launch.timeStep("upgrade.workspaceDatabase", () =>
    upgradeWorkspaceDatabase(launch),
  );
  // Before the workspace starts, which puts in place the writer every write
  // to a chat's store appends through: a chat whose conversation is still in
  // its `chat.db` has to be on its records before one can reach them.
  if (launch.quitUnderWay()) {
    return;
  }
  if (settled.records && !swept) {
    await launch.withholdChats([]);
  } else {
    await launch.whileUpdating(() =>
      launch.timeStep("upgrade.convertChatDatabases", () =>
        convertChatDatabases(launch),
      ),
    );
  }
  // Then what each chat's `settings.json` held goes where this build keeps
  // it, from the records just converted, before anything reads a chat.
  if (launch.quitUnderWay()) {
    return;
  }
  if (!settled.settings || swept) {
    await launch.whileUpdating(() =>
      launch.timeStep("upgrade.convertChatSettings", () =>
        convertChatSettings(launch),
      ),
    );
  }
  // A folder of the six under another case (`skills/`, which a build before
  // kept there) is the one each step below finds under the app's name on a
  // file system that reads both as one, so it takes that name first. Not
  // while the layout upgrade still has a folder to move in: it finds `chats/`
  // and `projects/` by the lowercase names earlier builds wrote, and one
  // renamed here is one it never finds again.
  if (launch.quitUnderWay()) {
    return;
  }
  if (layoutSettled) {
    for (const step of await launch.migrations.settleKeyFolderCase({
      rootDir,
    })) {
      launch.log.info(`Folder case: ${step}`);
    }
  } else {
    launch.log.warn(
      "Folder case: left as it is until the layout upgrade has moved every folder",
    );
  }
  // The person's own folders come out of `.instrument/` before anything
  // reads one of them.
  if (launch.quitUnderWay()) {
    return;
  }
  await moveFolderOut(launch, "Memory", () =>
    launch.migrations.moveMemoriesToFolder({ rootDir }),
  );
  if (launch.quitUnderWay()) {
    return;
  }
  await moveFolderOut(launch, "Skills", () =>
    launch.migrations.moveSkillsToFolder({ rootDir }),
  );
  if (launch.quitUnderWay()) {
    return;
  }
  await moveFolderOut(launch, "Projects", () =>
    launch.migrations.moveProjectsToFolder({ rootDir }),
  );
  // And the drafts come into `.instrument/drafts/`, in this build's shape.
  if (launch.quitUnderWay()) {
    return;
  }
  await launch.timeStep("upgrade.moveDraftsIn", () => moveDraftsIn(launch));
  // Last, the guide for another coding agent opened in the workspace, once
  // `.instrument/` is in this build's shape.
  if (launch.quitUnderWay()) {
    return;
  }
  await launch.timeStep("upgrade.writeDataDirReadme", () => writeGuide(launch));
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
 * Reports a step's failure, except under a quit approved while it ran, whose
 * teardown stops the host the step was asking: the next launch makes the
 * step again. A run of the host that ended under the step otherwise
 * (`runEndedUnder`) is thrown on, for the caller to make the steps again on
 * the next run.
 */
function captureStepFailure(launch: LaunchUpgrades, error: unknown) {
  if (launch.quitUnderWay()) {
    return;
  }
  if (launch.runEndedUnder(error)) {
    throw error;
  }
  launch.capture(error);
}

/**
 * Write `.instrument/README.md` where it differs from this build's guide.
 * A failure must not block boot.
 */
async function writeGuide(launch: LaunchUpgrades) {
  const { rootDir } = launch;
  try {
    if (await launch.migrations.writeDataDirReadme({ rootDir })) {
      launch.log.info("Wrote the workspace guide in .instrument/README.md");
    }
  } catch (error) {
    captureStepFailure(launch, error);
  }
}

async function upgradeWorkspaceDatabase(launch: LaunchUpgrades) {
  const { rootDir } = launch;
  try {
    const settled = await launch.migrations.settleWorkspaceDb({
      machineDir: launch.machineDir,
      rootDir,
    });
    for (const step of settled.done) {
      launch.log.info(`Workspace database: ${step}`);
    }
    if (settled.failed > 0) {
      launch.log.warn(
        `Left ${settled.failed} workspace database step${settled.failed === 1 ? "" : "s"} for the next boot`,
      );
    }
  } catch (error) {
    captureStepFailure(launch, error);
  }
}

/**
 * Give each chat the database that holds its conversation, before the
 * workspace opens one. Runs for every workspace, a folder the person picked
 * included, where the rest of the upgrade runs only on one in the app's own
 * data. Idempotent; a failure must not block boot.
 */
async function nameChatDatabases(launch: LaunchUpgrades) {
  const { rootDir } = launch;
  try {
    reportChatRecords(
      launch.log,
      await launch.migrations.renameChatDatabases({ rootDir }),
    );
  } catch (error) {
    captureStepFailure(launch, error);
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
function reportChatRecords(log: UpgradeLog, records: ChatRecordsSplit) {
  logDone(log, "Chat records", records.done);
  if (records.failed > 0) {
    log.warn(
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
function logDone(log: UpgradeLog, area: string, done: readonly string[]) {
  const problems = done.filter((step) => /^left |\bcould not\b/.test(step));
  const moved = done.length - problems.length;
  if (moved > 0) {
    log.info(`${area}: ${moved} step${moved === 1 ? "" : "s"} done`);
  }
  for (const step of problems) {
    log.info(`${area}: ${step}`);
  }
}

/**
 * Bring the folders granted under each project out of its `AGENTS.md` and
 * into this computer's permission settings, once per computer. A failure must
 * not block boot; one before the settings are written is tried again next
 * launch.
 */
async function markProjectFoldersSeen(launch: LaunchUpgrades) {
  try {
    await launch.migrations.markedWhereNoSettings({
      machineDir: launch.machineDir,
    });
  } catch (error) {
    captureStepFailure(launch, error);
  }
}

/**
 * Whether this computer has turned the projects in `Projects/` into records
 * over their folders. One that cannot tell reads as not yet, so the steps
 * run, each of which is idempotent.
 */
async function adoptedProjectFolders(launch: LaunchUpgrades): Promise<boolean> {
  try {
    return await launch.migrations.projectFoldersAdopted({
      machineDir: launch.machineDir,
    });
  } catch (error) {
    captureStepFailure(launch, error);
    return false;
  }
}

/**
 * The launch's steps over the synced stores, in order, once the copier is
 * installed and has looked through the workspace folder, each on the
 * started run of the host (`migrations`, which here is the run whose start
 * installed the copier the steps open their stores on): what earlier
 * builds kept in files, and what `upgradeWorkspace` held for a store, goes
 * into the projects store. Each opens its stores on the local copy, which
 * then has every device's lines the workspace folder had: the first look on
 * a first launch can take as long as the folder takes to download, and a
 * step that ran on an empty local copy would write over what another device
 * already did. So none of them holds up the launch: the app runs from the
 * start without them, a project reading as an earlier build left it until
 * its step is done, as on a computer another device's changes have yet to
 * reach. Each step is idempotent, and a failure leaves its work for the
 * next launch, except a run of the host ending under one, which is thrown
 * on as `upgradeWorkspace` throws it. The steps over the projects a
 * computer has yet to adopt run with the update on the quit's list of
 * reasons, as `upgradeWorkspace`'s steps with work do. A quit approved
 * while they run ends them between steps, unreported, as it does
 * `upgradeWorkspace`.
 */
export async function upgradeWorkspaceStores({
  records,
  ...launch
}: LaunchUpgrades & {
  /** The records copier, whose first look the steps wait for. */
  records: { lookedOnce: () => Promise<void> };
}): Promise<void> {
  await records.lookedOnce();
  if (launch.quitUnderWay()) {
    return;
  }
  // The 1.x projects the layout sweep filed chats under become projects
  // before anything reads the projects.
  await makeLegacyProjects(launch);
  if (launch.quitUnderWay()) {
    return;
  }
  // The steps below read every folder in `Projects/` as a project, as builds
  // before 3.0 did, and write its `.instrument-project`, so they run only
  // until this computer has adopted those folders as records.
  const adopted = await adoptedProjectFolders(launch);
  if (!adopted) {
    if (launch.quitUnderWay()) {
      return;
    }
    // Each project's files become what this build reads, which is its own
    // step: the folder moved whatever was inside it, and one already
    // converted is left alone.
    await launch.whileUpdating(() => convertProjectFiles(launch));
    if (launch.quitUnderWay()) {
      return;
    }
    // The folders an earlier build granted in a project's file come onto
    // this computer's permission settings.
    await launch.whileUpdating(() => moveProjectFolderGrants(launch));
  }
  if (launch.quitUnderWay()) {
    return;
  }
  // Then each project becomes a record naming its folder, with this
  // computer's list of its folders, and its `.instrument-project` goes. On a
  // computer that has adopted them, only a folder that still has a marker is
  // read, and the step costs a listing of `Projects/` where none has one.
  const adoptFolders = () => adoptProjects(launch);
  await (adopted ? adoptFolders() : launch.whileUpdating(adoptFolders));
  if (launch.quitUnderWay()) {
    return;
  }
  // Last, over every record the steps above wrote.
  await giveBackProjectNames(launch);
}

/**
 * Make each 1.x project the layout sweep held into a project. A failure must
 * not block anything, and the next launch tries again.
 */
async function makeLegacyProjects(launch: LaunchUpgrades) {
  const { deviceId, rootDir } = launch;
  try {
    const { left, made } = await launch.migrations.makeHeldLegacyProjects({
      machineDir: launch.machineDir,
      place: { device: deviceId, rootDir },
    });
    if (made > 0) {
      launch.log.info(`Projects: made ${made} project(s) from 1.x projects`);
    }
    if (left > 0) {
      launch.log.warn(
        `Projects: left ${left} 1.x project(s) for the next launch to make`,
      );
    }
  } catch (error) {
    captureStepFailure(launch, error);
  }
}

/**
 * Give every project a name and its folder in its record, list its folders
 * on this computer, and take each `.instrument-project` away, once per
 * computer and again while a folder still has one. A failure must not
 * block anything, and the next launch tries again.
 */
async function adoptProjects(launch: LaunchUpgrades) {
  const { deviceId, rootDir } = launch;
  try {
    const adopted = await launch.migrations.adoptProjectFolders({
      machineDir: launch.machineDir,
      place: { device: deviceId, rootDir },
    });
    logDone(launch.log, "Projects", adopted.done);
    for (const each of adopted.left) {
      launch.log.warn(`Projects: left ${each.where} as it was: ${each.reason}`);
    }
  } catch (error) {
    captureStepFailure(launch, error);
  }
}

/**
 * Give back the name of any project a build before 3.0 wrote over, which
 * one on another computer can do at any time, so every launch. A failure
 * must not block anything, and the next launch tries again.
 */
async function giveBackProjectNames(launch: LaunchUpgrades): Promise<void> {
  const { deviceId, rootDir } = launch;
  try {
    const { restored } = await launch.migrations.restoreProjectNames({
      device: deviceId,
      rootDir,
    });
    if (restored.length > 0) {
      launch.log.info(
        `Projects: gave back the name a build before 3.0 wrote over to ${restored.join(", ")}`,
      );
    }
  } catch (error) {
    captureStepFailure(launch, error);
  }
}

async function moveProjectFolderGrants(launch: LaunchUpgrades) {
  const { deviceId, rootDir } = launch;
  try {
    const { moved } = await launch.migrations.moveProjectFolders({
      machineDir: launch.machineDir,
      place: { device: deviceId, rootDir },
    });
    if (moved > 0) {
      launch.log.info(
        `Project folders: moved ${moved} project${moved === 1 ? "" : "s"}' folders onto this computer's settings`,
      );
    }
  } catch (error) {
    captureStepFailure(launch, error);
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
async function convertChatDatabases(launch: LaunchUpgrades) {
  const { deviceId, rootDir } = launch;
  try {
    const converted = await convertChatRecords({
      appVersion: launch.appVersion,
      convert: (chatsDir, { app, deviceId: device }) =>
        launch.migrations.convertWorkspaceChats({
          app,
          chatsDir,
          deviceId: device,
        }),
      deviceId,
      machineDir: launch.machineDir,
      rootDir,
    });
    logDone(launch.log, "Chat records", converted.done);
    for (const { reason, where } of converted.left) {
      launch.log.warn(
        `Chat records: left ${where} on its database and will try again next launch: ${reason}`,
      );
    }
    // A chat whose conversation sits in the database alone would open with
    // nothing in it, and a message sent there would keep every later launch
    // from converting it, so it stays out of the list until one does, and
    // Help says so rather than leaving the person to wonder where it
    // went.
    await launch.withholdChats(converted.onDatabaseAlone);
    launch.noteChatsLeftBehind(converted.left.length);
  } catch (error) {
    captureStepFailure(launch, error);
    if (!launch.quitUnderWay()) {
      await launch.withholdChats([]);
    }
  }
}

/**
 * Carry what each chat's `settings.json` held to where this build keeps it.
 * Runs after the database converter, since a chat's settings land on its
 * records; a chat still on its database keeps its file for the next launch.
 * Idempotent, and a failure must not block boot.
 */
async function convertChatSettings(launch: LaunchUpgrades) {
  const { deviceId, rootDir } = launch;
  try {
    const converted = await launch.migrations.convertChatSettingsFiles({
      chatsDir: workspaceLayout(rootDir).chatsDir,
      deviceId,
      machineDir: launch.machineDir,
    });
    logDone(launch.log, "Chat settings", converted.done);
    for (const { reason, where } of converted.left) {
      launch.log.warn(
        `Chat settings: left ${where} for the next launch: ${reason}`,
      );
    }
    if (converted.left.length === 0) {
      markChatSettingsConverted(rootDir);
    }
  } catch (error) {
    captureStepFailure(launch, error);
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
async function moveDraftsIn(launch: LaunchUpgrades) {
  const { rootDir } = launch;
  try {
    const { converted, movedIn } = await launch.settleDrafts({
      machineDir: launch.machineDir,
      rootDir,
    });
    for (const moved of [movedIn, converted]) {
      for (const step of moved.done) {
        launch.log.info(`Drafts: ${step}`);
      }
      for (const { reason, where } of moved.left) {
        launch.log.warn(`Drafts: left ${where} where it is: ${reason}`);
      }
    }
  } catch (error) {
    captureStepFailure(launch, error);
  }
}

/**
 * Move the memories an earlier build hid in the workspace's `.instrument/`
 * out to `Memory/`, where the person can read and edit them. Runs for every
 * workspace, since every build so far hid them wherever the workspace was
 * kept. Idempotent, and a workspace that already holds `Memory/` is left
 * alone; a failure must not block boot.
 */
async function moveFolderOut(
  launch: LaunchUpgrades,
  what: string,
  move: () => Promise<FolderMoved>,
) {
  try {
    const moved = await launch.timeStep(`upgrade.move${what}`, move);
    switch (moved.kind) {
      case "already-there":
        launch.log.warn(
          `${what}: left ${moved.left} hidden, since ${moved.where} already has one of each name`,
        );
        break;
      case "failed":
        launch.log.warn(
          `${what}: left where it was, and the next launch tries again: ${moved.error}`,
        );
        break;
      case "moved":
        launch.log.info(
          `${what}: moved ${moved.count} to ${moved.where}${moved.left > 0 ? `, and left ${moved.left} hidden` : ""}`,
        );
        break;
      case "none":
        break;
    }
  } catch (error) {
    captureStepFailure(launch, error);
  }
}

/**
 * Turn each project's hidden settings and instructions into its record and
 * the `AGENTS.md` a person reads and edits. Runs after the folder itself is
 * out, for every workspace, since every build so far wrote the two files.
 * Idempotent, and a project that already has its file is left alone; a
 * failure must not block boot.
 */
async function convertProjectFiles(launch: LaunchUpgrades) {
  const { deviceId, rootDir } = launch;
  try {
    logProjectSteps(
      launch.log,
      await launch.migrations.convertProjectsToProjectFiles({
        device: deviceId,
        rootDir,
      }),
    );
  } catch (error) {
    captureStepFailure(launch, error);
  }
}

function logProjectSteps(
  log: UpgradeLog,
  {
    done,
    left,
  }: {
    done: string[];
    left: { reason: string; where: string }[];
  },
) {
  for (const line of done) {
    log.info(`Projects: ${line}`);
  }
  for (const each of left) {
    log.warn(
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
  launch: LaunchUpgrades,
): Promise<{ settled: boolean; swept: boolean }> {
  const { rootDir } = launch;
  try {
    const migrationStartedAt = performance.now();
    // Each mark it writes is kept as its step finishes, through main's
    // `layoutMarks` service.
    const { machineDir } = launch;
    const migrated = await launch.migrations.migrateWorkspaceLayout({
      machineDir,
      filesDir: path.join(
        unchosenOutputFolder(launch.userDataDir),
        FILES_FOLDER_NAME,
      ),
      marks: workspaceLayoutMarks(rootDir).read(),
      rootDir,
      workFoldersDir: launch.workFoldersDir,
    });
    for (const step of launch.rewriteStoredPaths({
      machineDir,
      moves: migrated.moved,
    })) {
      launch.log.info(`App folders: ${step}`);
    }
    if ("failed" in migrated) {
      throw fromWireError(migrated.failed);
    }
    const { migration } = migrated;
    launch.log.info(
      `Workspace layout migration: ${Math.round(performance.now() - migrationStartedAt)}ms`,
    );
    for (const step of migration.appFolders.done) {
      launch.log.info(`App folders: ${step}`);
    }
    if (migration.appFolders.failed > 0) {
      launch.log.warn(
        `Left ${migration.appFolders.failed} app folder entr${migration.appFolders.failed === 1 ? "y" : "ies"} to move on the next boot`,
      );
    }
    if (migration.movedTaskCount > 0) {
      launch.log.info(`Migrated ${migration.movedTaskCount} task(s) to tasks/`);
    }
    if (migration.legacyTasks.adoptedCount > 0) {
      launch.log.info(
        `Made ${migration.legacyTasks.adoptedCount} earlier task(s) into chats, and set aside ${migration.legacyTasks.emptyCount} empty one(s)`,
      );
    }
    if (migration.legacyTasks.leftOver > 0) {
      launch.log.warn(
        `Left ${migration.legacyTasks.leftOver} earlier task(s) or project(s) to move on the next boot`,
      );
    }
    for (const task of migration.legacyTasks.unreadable) {
      launch.log.warn(
        `Left the earlier task in ${task} where it is: its database could not be read`,
      );
    }
    reportChatRecords(launch.log, migration.chatRecords);
    if (migration.removedBrowserProfileCloneCount > 0) {
      launch.log.info(
        `Deleted ${migration.removedBrowserProfileCloneCount} leftover browser profile clone(s)`,
      );
    }
    if (migration.conflictedTaskIds.length > 0) {
      // A legacy task was abandoned because tasks/<id> already exists. The
      // marker means this won't retry, so the leftover copy lingers in
      // projects/ -- surface it.
      launch.log.warn(
        "Workspace layout migration left legacy task copies in projects/ (id already exists under tasks/)",
        { conflictedTaskIds: migration.conflictedTaskIds },
      );
    }
    return {
      settled: migration.appFolders.failed === 0,
      swept: migration.swept,
    };
  } catch (error) {
    captureStepFailure(launch, error);
    // How far it got is unknown, so the steps over every chat run.
    return { settled: false, swept: true };
  }
}
