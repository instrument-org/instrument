// What the desktop app's main process loads from the workspace once its first
// window is up, with what it loads before that (`./launch`).
export * from "./launch";
export { createLoopbackSignIn } from "./lib/model-access/loopback-sign-in";
export {
  type Action,
  ActionSchema,
  type ActionInput,
  type HistoryAction,
  type LoggedAction,
  LoggedActionSchema,
} from "./lib/actions/schema";
export {
  LOCAL_NETWORK_RULES_PATH,
  type LocalNetworkAccess,
  readLocalNetworkAccess,
} from "./lib/mac-local-network";
export { closeAgentBrowserSessionsOfEndedApps } from "./lib/agent-browser-cleanup";
export {
  type AppCatalogEntry,
  catalogEntryIconApp,
  isDesktopAppOnly,
  isOfferedOn,
  catalogEntryForApp,
  appCatalogChanges,
  applyServedAppCatalog,
  getAppCatalog,
} from "./lib/apps/catalog";
export {
  catalogEntriesFromBrowser,
  catalogEntryOfferedAt,
  type UsedAddress,
} from "./lib/apps/from-browser";
export {
  catalogEntriesOnThisMac,
  catalogMacBundleIds,
} from "./lib/apps/on-this-mac";
export { wayOfApp } from "./lib/apps/app-way";
export { type AppSetting, type AppSettings } from "./lib/app-settings";
export { parseRecordFileName } from "./lib/records/file-names";
export { type MediaSession } from "./lib/chat/sign-in-wake";
export {
  emptyLeftOnPage,
  frameAutoAttach,
  isPageWork,
  type LeftOnPage,
  noteLeftOnPage,
  noteSetting,
  undoLeftOnPage,
} from "./logic/server/routes/cdp-page-commands";
export { connectedAccountsIn } from "./lib/apps/stored-connections";
export { isWebAppAddress } from "./lib/apps/app-address";
export {
  cloudServiceFolders,
  computerPlaces,
} from "./lib/chat/computer-places";
export { AppSlugSchema } from "./lib/apps/manifest";
export { appHomeFor, appSiteFor } from "./lib/apps/site";
export {
  DIRECTORY_ICON_FILE_PATTERN,
  DIRECTORY_ICONS_DIR_NAME,
  readDirectoryIcons,
} from "./lib/apps/directory-icon";
export {
  catalogEntryLocalServer,
  catalogOtherWays,
  directoryKeyWay,
} from "./lib/apps/catalog-setups";
export {
  catalogSignInKind,
  catalogWayIn,
  offersAnotherAccount,
} from "./lib/apps/way-in";
export { listApps } from "./lib/apps/store";
export { pictureVersion } from "./lib/apps/icon";
export { BACKGROUND_PROCESS_TEARDOWN_MS } from "./lib/background-process-teardown";
export {
  fromWireError,
  type FromWorker,
  GRANTED_PORT_ARGUMENT,
  type ShellPortGrant,
  type ToWorker,
} from "./lib/bash-worker/protocol";
export { CdpCommandTimeoutError } from "./lib/cdp-command-timeout-error";
export {
  runningScriptAskedFor,
  scriptStillRunningMessage,
} from "./lib/running-page-script";
export {
  type CdpMethod,
  cdpMethodsHandled,
  isKnownCdpMethod,
} from "./lib/cdp-methods";
export { FFMPEG_PATH, FFPROBE_PATH } from "./lib/ffmpeg";
export { SEVEN_ZIP_PATH } from "./lib/seven-zip";
export {
  migrateWorkspaceLayout,
  renameChatDatabases,
} from "./lib/migrate-workspace-layout";
export { makeHeldLegacyProjects } from "./lib/migrate-legacy-tasks";
export { projectFoldersAdopted } from "./lib/chat/project-folders-file";
export { listProjects } from "./lib/chat/projects";
export { STOP_AGENTS_FOR_QUIT_MS } from "./lib/chat/stop-failsafe";
export { readRefusalOf } from "./lib/read-refusal";
export { appBundleId } from "./lib/permissions/apps";
export {
  allowThroughProtection,
  confirmedBlock,
  isOurProgram,
} from "./lib/permissions/windows-protection";
export { settleWorkspaceDb } from "./lib/settle-workspace-db";
export { BROWSER_FOLDER_NAMES, TASKS_DIR_NAME } from "./constants";
export {
  chatsOnDatabaseAlone,
  convertWorkspaceChats,
} from "./lib/records/convert/convert-chat";
export { convertChatSettingsFiles } from "./lib/records/convert/convert-chat-settings";
export { nextRunTimes } from "./lib/schedule/run-times";
export { type RunUnderWay } from "./lib/schedule/scheduler";
export { type Schedule } from "./schemas/schedule";
export { settleDrafts } from "./lib/drafts/boot";
export {
  type DraftToSettle,
  type SentDraftsSettled,
  settleSentDrafts,
} from "./lib/drafts/send";
export { DocumentChangedError } from "./lib/document-changed-error";
export { createEventStream } from "./lib/event-stream";
export { loadInNewTab, onFirstAddress, whyNoPage } from "./lib/new-tab-load";
export { moveMemoriesToFolder } from "./lib/memory/move";
export { moveSkillsToFolder } from "./lib/skills-move";
export {
  convertProjectsToProjectFiles,
  moveProjectsToFolder,
} from "./lib/projects-move";
export { chatRecords, refuseChatRecordsHere } from "./lib/records/chat-records";
export {
  type DeviceId,
  DeviceIdSchema,
  newDeviceId,
} from "./lib/records/device-id";
export {
  DEVICE_FILE_NAME,
  readComputerForm,
  readComputerName,
  readDeviceFile,
  whenWorkspaceHasOtherDevice,
  whenWorkspaceHasPhone,
  writeDeviceFile,
} from "./lib/records/device-file";
export {
  addressOnThisComputer,
  type ComputerPlaces,
  readOtherDevicePlaces,
} from "./lib/records/device-places";
export { watchDevices } from "./lib/synced-store/watch-devices";
export {
  DEVICE_STATUS_HEARTBEAT_MS,
  type DeviceStatus,
  isSameDeviceStatus,
  readDarkWake,
  writeDeviceStatusFile,
  writeDeviceStatusFileSync,
} from "./lib/records/device-status-file";
export {
  dropOldDeviceNotices,
  NOTICE_FRESH_MS,
  writeDeviceNotice,
} from "./lib/records/device-notices-file";
export {
  openSyncedStore,
  type SyncedStore,
  type SyncedStoreOptions,
} from "./lib/synced-store/synced-store";
export { type SyncedDomain } from "./lib/synced-store/domains";
export {
  closeHeldStores,
  refuseHeldStoresHere,
  storeFolders,
  storeFoldersInCopy,
} from "./lib/synced-store/held-stores";
export { refuseWorkspaceConfigHere } from "./lib/workspace-config";
export { refuseWorkspacePlacesHere } from "./lib/workspace-places";
export { installRecordsCopier } from "./lib/local-records/held-copies";
export { CopierClient } from "./lib/local-records/copier-client";
export {
  copierInThisProcess,
  spawnCopier,
} from "./lib/local-records/copier-process";
export { localRecordsLayout } from "./lib/local-records/local-layout";
export { upgradeLeftoversDir } from "./lib/upgrade-leftovers";
export {
  isSyncedFileName,
  type SyncedOp,
} from "./lib/synced-store/synced-record";
export { runtimeLayout } from "./lib/runtime-dir";
export { type Bitmap } from "./lib/pictures/png";
export { ownFolder } from "./lib/own-file";
export { type PagePicker } from "./lib/chat/page-pickers";
export { USE_MARK_RETRY_MS } from "./lib/chat/person-used-tabs";
export { type BrowserSiteRead } from "./schemas/browser-site";
export { type Chat } from "./lib/chat/chats";
export { settleIsNews } from "./lib/chat/settle-is-news";
export { type TrayChat, trayChatsOf } from "./lib/chat/tray-chats";
export { type ChatAtWork } from "./lib/chat/chats-at-work";
export { notificationLine } from "./lib/chat/notification-text";
export { type ChatAppUse } from "./lib/chat/app-use";

export { setOutputFolderHere } from "./lib/chat/output-folder";
export {
  chatDeveloperDetailsText,
  chatForAgentText,
} from "./lib/chat/chat-for-agent";
export { watchFolder } from "./lib/folder-watch";
export { watch } from "./lib/watcher-worker/client";
export { leftOutNotice } from "./lib/left-out-notice";
export { osName } from "./lib/get-system-info";
export { getMimeType } from "./lib/get-mime-type";
export { serveStaticFile } from "./logic/server/serve-static";
export { type WorkspaceInput } from "./lib/workspace";
export {
  createPageClocks,
  DISCARD_CHECK_MS,
  type PageClocks,
  type PageClocksInput,
  type PageReading,
} from "./lib/page-clocks";
export {
  type MemoryLevel,
  nextPageState,
  type PageFacts,
  pagesToClose,
  SLEEP_RECHECK_MS,
} from "./lib/page-lifetime";
export { isReportableRPCError, RPC_ERROR_CODES } from "./rpc/report-policy";
export { stampInboxSeq } from "./lib/workspace-host/inbox-barrier";
export { rowBeingAnswered } from "./lib/workspace-host/crossing";
export { serveMain } from "./lib/workspace-host/main-contract";
export { copierServiceOf } from "./lib/workspace-host/main-contract/copier";
export { loginShellAnswered, shellPathReady } from "./lib/login-shell-path";
export { programSearchPath } from "./lib/program-search-path";
export { installedRouteAnswer } from "./lib/system-proxy";
export { browserStateOf } from "./lib/workspace-host/main-state/browser";
export { type SignInPage, signInOfState } from "./lib/apps/sign-in-pages";
export { filesStateOf } from "./lib/workspace-host/main-state/files";
export { hostedStateOf } from "./lib/workspace-host/main-state/hosted";
export { modelsStateOf } from "./lib/workspace-host/main-state/models";
export { preferencesStateOf } from "./lib/workspace-host/main-state/preferences";
export { timeZoneStateOf } from "./lib/workspace-host/main-state/time-zone";
export {
  rethrowWireErrors,
  throwWireErrors,
} from "./lib/workspace-host/wire-error";
export {
  processExists,
  terminateProcess,
  terminateSubprocessTree,
} from "./lib/subprocess-tree";
export { applyMapChanges } from "./lib/workspace-host/map-changes";
export { WorkspaceNotStartedError } from "./lib/workspace-not-started-error";
export { askTargetName, siteOf } from "./lib/permissions/ask-target";
export { isInPasswordsPlace } from "./lib/permissions/places";
export { type Ask } from "./schemas/chat-state";
export { distinct, liveRead, where } from "./rpc/live-read";
export { type AbsolutePath, AbsolutePathSchema } from "./schemas/paths";
export { StoreId } from "./schemas/store-id";
export {
  type FinderEntry,
  FinderEntrySchema,
  resolveThroughAliases,
} from "./lib/chat/finder-entries";
export { type ChatId, ChatIdSchema } from "./schemas/chat-id";
export { type AgentBookmarks } from "./schemas/bookmark-change";
export { type Refused } from "./schemas/refused";
export {
  type AgentTabs,
  NO_PAGE_OPENED,
  NO_WINDOW_OPEN,
  type TabAct,
  type TabAsk,
  type TabRead,
  WINDOW_DID_NOT_ANSWER,
  type WindowTabAction,
  type WindowTabAnswer,
  WindowTabAnswerSchema,
} from "./schemas/window-tab";
export {
  type SessionMessageDataPart,
  type SignInCookieSite,
} from "./schemas/session/message-data-part";
export {
  type ApproximateLocation,
  ApproximateLocationSchema,
} from "./schemas/approximate-location";
export { type PlatformSearchRequest } from "./schemas/web-search";
export {
  type BrowserTargetId,
  BrowserTargetIdSchema,
  browserTargetOf,
  browserTargetOrNull,
  type VisitId,
  VisitIdSchema,
  parseBrowserTargetId,
} from "./types";
export { type SandboxOff } from "./lib/native-sandbox";
export {
  BOOKMARKS_NOT_READ,
  BOOKMARKS_READ_WAIT_MS,
} from "./model-text/commands/bookmarks-command";
