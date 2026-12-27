// The upgrades every process that starts the workspace makes to its folders
// and stores, in order, once its host is up: each step runs in the host, and
// what is the process's own (the drafts, the notices, the boot timings) is
// passed in. Apart from `./launch`, which the desktop app loads before its
// first window. With them are the steps the app's main process runs itself
// (settling its drafts) and the conversions its tests run one at a time.
export { convertChatRecords } from "./lib/launch/convert-chat-records";
export {
  type LaunchUpgrades,
  upgradeWorkspace,
  upgradeWorkspaceStores,
} from "./lib/launch/upgrade-workspace";
export { projectFoldersAdopted } from "./lib/chat/project-folders-file";
export { settleDrafts } from "./lib/drafts/boot";
export {
  type DraftToSettle,
  type SentDraftsSettled,
  settleSentDrafts,
} from "./lib/drafts/send";
export { moveMemoriesToFolder } from "./lib/memory/move";
export { makeHeldLegacyProjects } from "./lib/migrate-legacy-tasks";
export {
  migrateWorkspaceLayout,
  renameChatDatabases,
} from "./lib/migrate-workspace-layout";
export {
  convertProjectsToProjectFiles,
  moveProjectsToFolder,
} from "./lib/projects-move";
export {
  chatsOnDatabaseAlone,
  convertWorkspaceChats,
} from "./lib/records/convert/convert-chat";
export { convertChatSettingsFiles } from "./lib/records/convert/convert-chat-settings";
export { settleWorkspaceDb } from "./lib/settle-workspace-db";
export { moveSkillsToFolder } from "./lib/skills-move";
export { upgradeLeftoversDir } from "./lib/upgrade-leftovers";
