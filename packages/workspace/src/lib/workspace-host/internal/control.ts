import { EventPublisher, type } from "@orpc/server";
import ms from "ms";
import { noop, sleep } from "radashi";

import { base } from "../../../rpc/base";
import { toWireError, type WireError } from "../../bash-worker/protocol";
import { closeAllAgentBrowserSessions } from "../../agent-browser-cleanup";
import {
  killAllBackgroundProcesses,
  listRunningBackgroundProcesses,
} from "../../background-processes";
import { stopBashWorker } from "../../bash-worker/client";
import { adoptProjectFolders } from "../../chat/adopt-project-folders";
import { stopAgentsForQuit } from "../../chat/stop-for-quit";
import { projectFoldersAdopted } from "../../chat/project-folders-file";
import { restoreProjectNames } from "../../chat/restore-project-names";
import { writeDataDirReadme } from "../../data-dir-readme";
import { settleKeyFolderCase } from "../../key-folder-case";
import { type LayoutMarks } from "../../layout-marks";
import { moveMemoriesToFolder } from "../../memory/move";
import { makeHeldLegacyProjects } from "../../migrate-legacy-tasks";
import {
  migrateWorkspaceLayout,
  renameChatDatabases,
  type WorkspaceLayoutMigration,
} from "../../migrate-workspace-layout";
import { linkOfficeIfInstalled } from "../../office/run";
import {
  markedWhereNoSettings,
  moveProjectFolders,
} from "../../permissions/move-project-folders";
import { prepareBundledSkills } from "../../prepare-bundled-skills";
import {
  convertProjectsToProjectFiles,
  moveProjectsToFolder,
} from "../../projects-move";
import { ensurePythonBase } from "../../python-base";
import { removeUnusedSkillEnvironments } from "../../skill-environments";
import { type PathMove, registerStoredPaths } from "../../rewrite-stored-paths";
import { withholdChats } from "../../record-folders";
import { convertChatSettingsFiles } from "../../records/convert/convert-chat-settings";
import { chatRecords } from "../../records/chat-records";
import { convertWorkspaceChats } from "../../records/convert/convert-chat";
import { type DeviceId } from "../../records/device-id";
import {
  startRecordArrivals,
  stopRecordArrivals,
} from "../../records/take-arrivals";
import { settleWorkspaceDb } from "../../settle-workspace-db";
import { moveSkillsToFolder } from "../../skills-move";
import { type WorkspacePlace } from "../../synced-store/held-stores";
import { stepFactsWritten } from "../../transcript/step-facts";
import { writesSettled } from "../../writes-under-way";
import { mainClient } from "../main-client";
import { workspacePlaces } from "../../workspace-places";

/**
 * How long the quit waits for the facts of the shell calls it ended before
 * it disposes the records. Bounded, since a job the services' stop could not
 * end never settles its facts, and well inside the slack main gives the
 * disposal (`QUIT_TEARDOWN_SLACK_MS`).
 */
const STEP_FACTS_AT_QUIT_MS = ms("500 ms");

/**
 * How long the quit waits for the writes under way to the key files and the
 * workspace's JSON files, beside the records' disposal and as well inside
 * its slack: a keyring that asks the person first may never answer.
 */
const WRITES_AT_QUIT_MS = ms("1 second");

/**
 * The launch's upgrades of the workspace folder, each the workspace's own
 * step of that name. Those over the folder answer before the workspace
 * starts; main asks for those over the synced stores once the records
 * copier has looked and the run has started, which installs it here.
 */
const bootMigrations = {
  adoptProjectFolders: base
    .input(type<{ machineDir: string; place: WorkspacePlace }>())
    .handler(({ input }) => adoptProjectFolders(input)),
  convertChatSettingsFiles: base
    .input(type<{ chatsDir: string; deviceId: DeviceId; machineDir: string }>())
    .handler(({ input }) => convertChatSettingsFiles(input)),
  convertProjectsToProjectFiles: base
    .input(type<WorkspacePlace>())
    .handler(({ input }) => convertProjectsToProjectFiles(input)),
  convertWorkspaceChats: base
    .input(type<{ app: string; chatsDir: string; deviceId: DeviceId }>())
    .handler(({ input: { app, chatsDir, deviceId } }) =>
      convertWorkspaceChats(chatsDir, { app, deviceId }),
    ),
  makeHeldLegacyProjects: base
    .input(type<{ machineDir: string; place: WorkspacePlace }>())
    .handler(({ input }) => makeHeldLegacyProjects(input)),
  markedWhereNoSettings: base
    .input(type<{ machineDir: string }>())
    .handler(({ input }) => markedWhereNoSettings(input.machineDir)),
  /**
   * `migrateWorkspaceLayout` over the marks main keeps of how far it has
   * brought the workspace (`marks`), read before it runs, each mark kept
   * through main's `layoutMarks.write` in the workspace at `rootDir` as its
   * step finishes. Answers whether it finished or `failed`, the error as it
   * crosses (`toWireError`), and either way the moves its steps wrote the
   * stored paths of (`moved`), for main to write into the stores it keeps,
   * which are registered with `registerStoredPaths` in main's process and
   * not this one.
   */
  migrateWorkspaceLayout: base
    .input(
      type<{
        filesDir: string;
        machineDir: string;
        marks: LayoutMarks;
        rootDir: string;
        workFoldersDir: string;
      }>(),
    )
    .handler(
      async ({
        input: { marks: read, ...input },
      }): Promise<
        ({ failed: WireError } | { migration: WorkspaceLayoutMigration }) & {
          moved: PathMove[];
        }
      > => {
        const written: LayoutMarks = {};
        const moved: PathMove[] = [];
        const stopNoting = registerStoredPaths("main's stores", ({ moves }) => {
          moved.push(...moves);
          return [];
        });
        try {
          const migration = await migrateWorkspaceLayout({
            ...input,
            marks: {
              read: () => ({ ...read, ...written }),
              write: async (change) => {
                await mainClient().layoutMarks.write(input.rootDir, change);
                Object.assign(written, change);
              },
            },
          });
          return { migration, moved };
        } catch (error) {
          return { failed: toWireError(error), moved };
        } finally {
          stopNoting();
        }
      },
    ),
  moveMemoriesToFolder: base
    .input(type<{ rootDir: string }>())
    .handler(({ input }) => moveMemoriesToFolder(input.rootDir)),
  moveProjectFolders: base
    .input(type<{ machineDir: string; place: WorkspacePlace }>())
    .handler(({ input }) => moveProjectFolders(input)),
  moveProjectsToFolder: base
    .input(type<{ rootDir: string }>())
    .handler(({ input }) => moveProjectsToFolder(input.rootDir)),
  moveSkillsToFolder: base
    .input(type<{ rootDir: string }>())
    .handler(({ input }) => moveSkillsToFolder(input.rootDir)),
  projectFoldersAdopted: base
    .input(type<{ machineDir: string }>())
    .handler(({ input }) => projectFoldersAdopted(input.machineDir)),
  renameChatDatabases: base
    .input(type<{ rootDir: string }>())
    .handler(({ input }) => renameChatDatabases(input.rootDir)),
  restoreProjectNames: base
    .input(type<WorkspacePlace>())
    .handler(({ input }) => restoreProjectNames(input)),
  settleKeyFolderCase: base
    .input(type<{ rootDir: string }>())
    .handler(({ input }) => settleKeyFolderCase(input.rootDir)),
  settleWorkspaceDb: base
    .input(type<{ machineDir: string; rootDir: string }>())
    .handler(({ input }) => settleWorkspaceDb(input)),
  /** Keeps the chat folders named out of the chat list (`withholdChats`). */
  withholdChats: base
    .input(type<{ folders: string[] }>())
    .handler(({ input }) => {
      withholdChats(input.folders);
    }),
  writeDataDirReadme: base
    .input(type<{ rootDir: string }>())
    .handler(({ input }) => writeDataDirReadme(input.rootDir)),
};

/** What main starts in the workspace once it is up, each the workspace's own of that name. */
const start = {
  ensurePythonBase: base.handler(() => ensurePythonBase()),
  linkOfficeIfInstalled: base.handler(() => linkOfficeIfInstalled()),
  prepareBundledSkills: base.handler(() =>
    prepareBundledSkills(workspacePlaces()),
  ),
  removeUnusedSkillEnvironments: base.handler(() =>
    removeUnusedSkillEnvironments(),
  ),
  /**
   * Starts noticing another device's chat records (`startRecordArrivals`),
   * in the workspace's chats folder as its device, and answers each error
   * it meets as it goes, as it crosses (`toWireError`).
   */
  startRecordArrivals: base.handler(async function* ({ signal }) {
    const errors = new EventPublisher<{ error: WireError }>();
    const heard = errors.subscribe("error", { signal });
    const { chatsDir, deviceId } = workspacePlaces();
    void startRecordArrivals({
      chatsDir,
      device: deviceId,
      onError: (error) => {
        errors.publish("error", toWireError(error));
      },
    });
    yield* heard;
  }),
};

/**
 * The workspace's part of the quit, each step one of the quit's stages and
 * run in their order: the agents stop while everything they use still
 * works, then their browser sessions close, then the services stop and, last,
 * the chat records are disposed.
 */
const quit = {
  /** Every agent browser session the workspace opened, closed (`closeAllAgentBrowserSessions`). */
  closeBrowserSessions: base.handler(() => closeAllAgentBrowserSessions()),
  /**
   * Every chat's records landed and synced (`chatRecords().dispose`), so
   * what the agents wrote as they stopped is on disk before the app goes.
   * First the facts of the shell calls the services' stop ended, which those
   * calls write as the stop reaches them (`stepFactsWritten`), waited for at
   * most `STEP_FACTS_AT_QUIT_MS`. Beside them, the keys, sign-ins and
   * connections being written (`writesSettled`), such as a token just
   * refreshed, whose service no longer takes the one before it.
   */
  disposeRecords: base.handler(async () => {
    const written = Promise.race([writesSettled(), sleep(WRITES_AT_QUIT_MS)]);
    await Promise.race([stepFactsWritten(), sleep(STEP_FACTS_AT_QUIT_MS)]);
    await chatRecords().dispose();
    await written;
  }),
  /**
   * The command and the agent's own label of each job still running in any
   * chat, oldest first (`listRunningBackgroundProcesses`).
   */
  runningJobs: base.handler(() =>
    listRunningBackgroundProcesses().map(({ command, explanation }) => ({
      command,
      ...(explanation === undefined ? {} : { explanation }),
    })),
  ),
  /** Every agent at work stopped (`stopAgentsForQuit`). */
  stopAgents: base.handler(({ context }) =>
    stopAgentsForQuit(context.services.workspace),
  ),
  /**
   * Agent-started servers and watchers ended, since they outlive the turn
   * that started them, then the shell's process and the watch on another
   * device's chat records. Answers within `BACKGROUND_PROCESS_TEARDOWN_MS`,
   * the one grace period every job's stop races, which main's call to it
   * at the quit is bounded by.
   */
  stopServices: base.handler(async () => {
    await killAllBackgroundProcesses().catch(noop);
    stopBashWorker();
    stopRecordArrivals();
  }),
};

/** Starting the workspace, its boot migrations, and stopping it at the quit. */
export const control = { bootMigrations, quit, start };
