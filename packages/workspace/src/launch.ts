// What the desktop app's main process loads before its first window is up:
// settling the workspace's folders and the login shell's PATH. Everything
// here is file and process plumbing, and nothing it imports may reach the
// agent (its tools, model text, machines or RPC), which loads with the rest
// of the app from `./electron`. The startup check
// (`apps/studio/scripts/check-startup-bundle.ts`) fails a build whose code
// before the window grows past its budget or takes in `ai`, just-bash or the
// MCP SDK.
export {
  CHAT_FOLDER_NAMES,
  LEGACY_TASK_DB_FILE_NAME,
  TASKS_DIR_NAME,
} from "./constants";
export {
  instrumentFolderInDocuments,
  instrumentFolderUnchosen,
} from "./lib/chat/output-folder";
export {
  type LayoutMarkStore,
  WORKSPACE_LAYOUT_VERSION,
} from "./lib/layout-marks";
export {
  readJsonRecordSync,
  updateJsonRecordSync,
} from "./lib/json-record-file";
export { localRecordsLayout } from "./lib/local-records/local-layout";
export { installAISDKWarningLogger } from "./lib/log-ai-sdk-warnings";
export { startLoginShellPath } from "./lib/login-shell-path";
export { runtimeLayout } from "./lib/runtime-dir";
export {
  ASIDE_INFIX,
  asidesOf,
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
  movedTo,
  type PathMove,
  registerStoredPaths,
  rewriteStoredPaths,
} from "./lib/rewrite-stored-paths";
