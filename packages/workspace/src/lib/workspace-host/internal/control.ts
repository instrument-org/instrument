import { EventPublisher, type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { adoptProjectFolders } from "../../chat/adopt-project-folders";
import { projectFoldersAdopted } from "../../chat/project-folders-file";
import { restoreProjectNames } from "../../chat/restore-project-names";
import { linkDarklineIfInstalled } from "../../darkline/install";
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
import { withholdChats } from "../../record-folders";
import { convertChatSettingsFiles } from "../../records/convert/convert-chat-settings";
import { convertWorkspaceChats } from "../../records/convert/convert-chat";
import { type DeviceId } from "../../records/device-id";
import { startRecordArrivals } from "../../records/take-arrivals";
import { settleWorkspaceDb } from "../../settle-workspace-db";
import { moveSkillsToFolder } from "../../skills-move";
import { type WorkspacePlace } from "../../synced-store/held-stores";

/**
 * The launch's upgrades of the workspace folder, each the workspace's own
 * step of that name. Those over the folder answer before the workspace
 * starts; those over the synced stores, once the records copier has looked.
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
   * brought the workspace (`marks`), read before it runs. Answers the marks
   * it wrote, for main to keep, whether it finished or `failed`.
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
        { marks: LayoutMarks } & (
          | { failed: Error }
          | { migration: WorkspaceLayoutMigration }
        )
      > => {
        const marks: LayoutMarks = {};
        try {
          const migration = await migrateWorkspaceLayout({
            ...input,
            marks: {
              read: () => ({ ...read, ...marks }),
              write: (change) => {
                Object.assign(marks, change);
              },
            },
          });
          return { marks, migration };
        } catch (error) {
          return {
            failed: error instanceof Error ? error : new Error(String(error)),
            marks,
          };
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
  linkDarklineIfInstalled: base.handler(() => linkDarklineIfInstalled()),
  linkOfficeIfInstalled: base.handler(() => linkOfficeIfInstalled()),
  prepareBundledSkills: base.handler(({ context }) =>
    prepareBundledSkills(context.workspaceConfig),
  ),
  /**
   * Starts noticing another device's chat records (`startRecordArrivals`),
   * in the workspace's chats folder as its device, and answers each error
   * it meets as it goes.
   */
  startRecordArrivals: base.handler(async function* ({ context, signal }) {
    const errors = new EventPublisher<{ error: unknown }>();
    const heard = errors.subscribe("error", { signal });
    const { chatsDir, deviceId } = context.workspaceConfig;
    void startRecordArrivals({
      chatsDir,
      device: deviceId,
      onError: (error) => {
        errors.publish("error", error);
      },
    });
    yield* heard;
  }),
};

/** Starting the workspace, its boot migrations, and stopping it at the quit. */
export const control = { bootMigrations, start };
