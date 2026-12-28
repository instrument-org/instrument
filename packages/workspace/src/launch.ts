// The workspace's launch, for every process that starts it (the desktop
// app's main process, a plain Node host, the evals): which workspace this
// computer opens and its machine folder (`lib/launch/workspaces.ts`), the
// device the launch writes as, the start values, and the folder and PATH
// plumbing main settles before its first window is up. What is the process's
// own (the bundled programs' places, where the device id is kept) is passed
// in. The upgrades it makes once its host is up are in `./upgrade`.
// Everything here is file and process plumbing, and nothing it imports may
// reach the agent (its tools, model text, machines or RPC), which loads with
// the rest of the app from `./electron`. The startup check
// (`apps/studio/scripts/check-startup-bundle.ts`) fails a build whose code
// before the window grows past its budget or takes in `ai`, just-bash or the
// MCP SDK.
export { CHAT_FOLDER_NAMES, TASKS_DIR_NAME } from "./constants";
export {
  instrumentFolderInDocuments,
  instrumentFolderUnchosen,
} from "./lib/chat/output-folder";
export { WORKSPACE_LAYOUT_VERSION } from "./lib/layout-marks";
export {
  chooseLaunchDeviceId,
  type HeldDevice,
  MACHINE_STATE_FILE_NAME,
} from "./lib/launch/launch-device-id";
export { pathKey, pathWithin, samePath } from "./lib/launch/path-identity";
export { workspaceStartValues } from "./lib/launch/start-values";
export {
  chatsOnThisComputer,
  claimUnplacedMachineDir,
  createdWorkspacesDir,
  DEFAULT_WORKSPACE_ID,
  defaultWorkspacePath,
  hasLegacyTask,
  entryPlacedAt,
  hasWorkspaceIdentity,
  holdsWorkspaceOf,
  isFirstLaunch,
  liveHolderOf,
  LOCAL_ID_LENGTH,
  MACHINE_DATA_FORMAT_VERSION,
  machineDirOwnedBy,
  markWorkspaceOpen,
  movesLeft,
  openElsewhereBy,
  type OpenWorkspace,
  readOwner,
  readRegistry,
  readWorkspaceIdentity,
  readWorkspaceIdentityToChange,
  registerWorkspaceFolder,
  releaseOpenMark,
  type ResolvedWorkspace,
  resolveWorkspace,
  settleWorkspace,
  unchosenOutputFolder,
  updateRegistry,
  userDataDirOf,
  WORKSPACE_FORMAT_VERSION,
  WorkspaceColorSchema,
  workspaceDbFileOf,
  type WorkspaceIdentity,
  WorkspaceIdentitySchema,
  workspaceLayoutMarks,
  workspaceMachineDirOf,
  type WorkspaceRegistry,
  writeJsonAtomic,
  writeWorkspaceIdentity,
} from "./lib/launch/workspaces";
export {
  readJsonRecordSync,
  setAsideDamagedRecordSync,
  updateJsonRecordSync,
} from "./lib/json-record-file";
export {
  copyUnreadable,
  removeExtraCopies,
  removeUnreadableCopies,
} from "./lib/unreadable-copies";
export { localRecordsLayout } from "./lib/local-records/local-layout";
export { installAISDKWarningLogger } from "./lib/log-ai-sdk-warnings";
export { startLoginShellPath } from "./lib/login-shell-path";
export { runtimeLayout } from "./lib/runtime-dir";
export {
  ASIDE_INFIX,
  asidesOf,
  /**
   * What `studio/no-junction-following-fs` asks for in place of `fs.cpSync`.
   *
   * @public
   */
  copyEntrySync,
  entryExists,
  isDirectorySync,
  mergeEntrySync,
  moveEntrySync,
  placeEntrySync,
  removeEntrySync,
  removeIfEmptySync,
  removePartialCopiesSync,
  setAsideSync,
} from "./lib/move-entry";
export { placePaths, startupPaths } from "./lib/permissions/places";
export {
  forgetMovesAhead,
  movedTo,
  noteMovesAhead,
  type PathMove,
  registerStoredPaths,
  rewriteStores,
  rewriteStoredPaths,
  type StoredPathRewrite,
} from "./lib/rewrite-stored-paths";
export { type FinderEntry, FinderEntrySchema } from "./schemas/finder-entry";
