// What the desktop app's main process loads from the workspace once its first
// window is up, with what it loads before that (`./launch`).
export * from "./launch";
export { newestActionIn } from "./lib/actions/log";
export { modelWords } from "./lib/actions/model-words";
export { REPEAT_WINDOW_MS } from "./lib/actions/read";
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
  isListedAddress,
  catalogKeyHelp,
  appCatalogChanges,
  applyServedAppCatalog,
  getAppCatalog,
  isPackageInDirectory,
} from "./lib/apps/catalog";
export { packageFirstPublished } from "./lib/apps/preflight";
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
export { type AppEvent } from "./lib/apps/changed";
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
export {
  type AppConnection,
  AppConnectionSchema,
  type AppConnectionStore,
  isConnected,
  type SignInEnd,
} from "./lib/apps/connection";
export { accountLabel } from "./lib/apps/account";
export {
  ACCOUNT_NAME_MAX_LENGTH,
  type AccountLook,
  accountPictureSource,
  nextIconColor,
} from "./lib/apps/account-look";
export { isWebAppAddress } from "./lib/apps/app-address";
export {
  commandSignInFor,
  isServicesOnlyApp,
} from "./lib/apps/command-sign-ins";
export {
  cloudServiceFolders,
  computerPlaces,
} from "./lib/chat/computer-places";
export {
  type AppManifest,
  type AppSlug,
  AppSlugSchema,
} from "./lib/apps/manifest";
export { keyAddress } from "./lib/apps/credential-origin";
export { appKeySlots } from "./lib/apps/keys";
export { unsendableKey } from "./lib/apps/request";
export { describeLocalLaunch } from "./lib/apps/mcp/local-server";
export { type McpOAuthStore } from "./lib/apps/mcp/oauth-provider";
export {
  credentialOrigin,
  type OriginBound,
  boundTo,
  type StoredAppKey,
} from "./lib/apps/origin-bound";
export { connectedElsewhereClauses } from "./lib/apps/elsewhere";
export { type AppOffer, appOffers } from "./lib/apps/offers";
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
export { bundledMacApp, macosRefusalError } from "./lib/apps/bundled-mac-app";
export { type AppInfo, APP_NAME_MAX_LENGTH, listApps } from "./lib/apps/store";
export { splitWay } from "./lib/apps/app-ways";
export { shownAppName } from "./lib/apps/app-file";
export { isXApp } from "./lib/apps/x-site";
export { type AppTestReport } from "./lib/apps/test-app";
export { BACKGROUND_PROCESS_TEARDOWN_MS } from "./lib/background-process-teardown";
export {
  fromWireError,
  type FromWorker,
  GRANTED_PORT_ARGUMENT,
  type ShellPortGrant,
  type ToWorker,
} from "./lib/bash-worker/protocol";
export { CdpCommandTimeoutError } from "./lib/cdp-command-timeout-error";
export { createTabGuestTarget } from "./lib/open-tab-guest";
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
export { type ChatRecordsSplit } from "./lib/split-chat-records";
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
export {
  BROWSER_FOLDER_NAMES,
  CHAT_DB_FILE_NAME,
  FILES_FOLDER_NAME,
  TASKS_DIR_NAME,
} from "./constants";
export {
  type ChatConversion,
  chatsOnDatabaseAlone,
  convertWorkspaceChats,
  type WorkspaceConversion,
} from "./lib/records/convert/convert-chat";
export { convertChatSettingsFiles } from "./lib/records/convert/convert-chat-settings";
export { nextRunTimes } from "./lib/schedule/run-times";
export { type RunUnderWay } from "./lib/schedule/scheduler";
export { type Schedule } from "./schemas/schedule";
export { settleDrafts } from "./lib/drafts/boot";
export {
  type DraftMessage,
  type DraftToSettle,
  type SentDraftsSettled,
  settleSentDrafts,
} from "./lib/drafts/send";
export { DocumentChangedError } from "./lib/document-changed-error";
export { createEventStream } from "./lib/event-stream";
export { moveMemoriesToFolder } from "./lib/memory/move";
export { type FolderMoved } from "./lib/move-out-of-data-dir";
export { moveSkillsToFolder } from "./lib/skills-move";
export {
  convertProjectsToProjectFiles,
  moveProjectsToFolder,
} from "./lib/projects-move";
export { chatRecords, refuseChatRecordsHere } from "./lib/records/chat-records";
export {
  chooseDeviceId,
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
  isSameModelList,
  type ListedModel,
  readDeviceModels,
  writeDeviceModelsFile,
} from "./lib/records/device-models-file";
export { readMachineId } from "./lib/records/machine-id";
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
export { type BrowserSite } from "./schemas/browser-site";
export { type Chat } from "./lib/chat/chats";
export { settleIsNews } from "./lib/chat/settle-is-news";
export { type TrayChat, trayChatsOf } from "./lib/chat/tray-chats";
export { type ChatAtWork, chatsAtWorkOf } from "./lib/chat/chats-at-work";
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
export { type WorkspaceInput } from "./machines/workspace";
export { type MemoryLevel } from "./machines/page-lifetime";
export { isReportableRPCError, RPC_ERROR_CODES } from "./rpc/report-policy";
export { stampInboxSeq } from "./lib/workspace-host/inbox-barrier";
export { serveConfigAsMain } from "./lib/workspace-host/main-contract";
export { copierServiceOf } from "./lib/workspace-host/main-contract/copier";
export { loginShellAnswered, shellPathReady } from "./lib/login-shell-path";
export { programSearchPath } from "./lib/program-search-path";
export { installedRoute } from "./lib/system-proxy";
export { browserStateOf } from "./lib/workspace-host/main-state/browser";
export { credentialsStateOf } from "./lib/workspace-host/main-state/credentials";
export { filesStateOf } from "./lib/workspace-host/main-state/files";
export { hostedStateOf } from "./lib/workspace-host/main-state/hosted";
export { modelsStateOf } from "./lib/workspace-host/main-state/models";
export { preferencesStateOf } from "./lib/workspace-host/main-state/preferences";
export { tabHostReads } from "./lib/workspace-host/main-state/tab-host";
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
export { type AbsolutePath } from "./schemas/paths";
export { StoreId } from "./schemas/store-id";
export {
  type FinderEntry,
  FinderEntrySchema,
  resolveThroughAliases,
} from "./lib/chat/finder-entries";
export { type ChatId, ChatIdSchema } from "./schemas/chat-id";
export {
  type WindowTabAnswer,
  type WindowTabRequest,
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
export {
  type OAuthClientInformationFull,
  type OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
export { type SandboxOff } from "./lib/native-sandbox";
export {
  BOOKMARKS_NOT_READ,
  BOOKMARKS_READ_WAIT_MS,
} from "./model-text/commands/bookmarks-command";
