// What the desktop app's main process loads from the workspace once its first
// window is up, with what it loads before that (`./launch`).
export * from "./launch";
export { newestActionIn } from "./lib/actions/log";
export { modelWords } from "./lib/actions/model-words";
export { readActions, REPEAT_WINDOW_MS } from "./lib/actions/read";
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
  catalogKeyHelp,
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
export { type AppEvent, appChanged } from "./lib/apps/changed";
export { parseRecordFileName } from "./lib/records/file-names";
export { type MediaSession } from "./lib/chat/sign-in-wake";
export {
  emptyLeftOnPage,
  frameAutoAttach,
  type LeftOnPage,
  noteLeftOnPage,
  noteSetting,
  undoLeftOnPage,
} from "./logic/server/routes/cdp-bridge";
export { isPageWork } from "./logic/server/routes/cdp-task-bridge";
export {
  type AccountCheck,
  checkAccountWithRequest,
} from "./lib/check-account";
export {
  type AppConnection,
  AppConnectionSchema,
  type AppConnectionStore,
  isConnected,
  type SignInEnd,
} from "./lib/apps/connection";
export { isWebAppAddress } from "./lib/apps/app-address";
export {
  commandSignInFor,
  isServicesOnlyApp,
} from "./lib/apps/command-sign-ins";
export { computerPlaces } from "./lib/chat/computer-places";
export {
  type AppManifest,
  type AppSlug,
  AppSlugSchema,
} from "./lib/apps/manifest";
export { appKeySlots } from "./lib/apps/keys";
export { unsendableKey } from "./lib/apps/request";
export { describeLocalLaunch } from "./lib/apps/mcp/local-server";
export { cancelMcpOAuth, completeMcpOAuth } from "./lib/apps/mcp/oauth-flow";
export { type McpOAuthStore } from "./lib/apps/mcp/oauth-provider";
export {
  credentialOrigin,
  type OriginBound,
  boundTo,
  type StoredAppKey,
} from "./lib/apps/origin-bound";
export { connectedElsewhereClauses } from "./lib/apps/elsewhere";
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
} from "./lib/apps/set-up";
export {
  catalogSignInKind,
  catalogWayIn,
  offersAnotherAccount,
} from "./lib/apps/way-in";
export { bundledMacApp, macosRefusalError } from "./lib/apps/mac-app";
export { APP_NAME_MAX_LENGTH, listApps } from "./lib/apps/store";
export { shownAppName } from "./lib/apps/app-file";
export { isXApp } from "./lib/apps/x-site";
export { type AppTestReport } from "./lib/apps/test-app";
export { appUpdate, appUpdateEnded } from "./lib/apps/update-connection";
export { BACKGROUND_PROCESS_TEARDOWN_MS } from "./lib/background-processes";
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
export { STOP_AGENTS_FOR_QUIT_MS } from "./machines/stop-failsafe";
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
  convertWorkspaceChats,
  type WorkspaceConversion,
} from "./lib/records/convert/convert-chat";
export { convertChatSettingsFiles } from "./lib/records/convert/convert-chat-settings";
export { chatModelURI } from "./lib/chat-settings";
export { nextRunTimes } from "./lib/schedule/run-times";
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
export { listMemories, memoryDir } from "./lib/memory/store";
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
export { appCatalogChanges } from "./lib/host-events";
export { type Chat, settleIsNews } from "./lib/chat/chats";
export { type TrayChat, trayChatsOf } from "./lib/chat/tray-chats";
export { notificationLine } from "./lib/chat/notification-text";

export { chatDir, chatIds } from "./lib/record-folders";
export { setOutputFolderHere } from "./lib/chat/output-folder";
export {
  chatDeveloperDetailsText,
  chatForAgentText,
} from "./lib/chat/chat-for-agent";
export { watchFolder } from "./lib/folder-watch";
export { chatSessions, chatStartedWithApp } from "./lib/chat-info";
export { osName } from "./lib/get-system-info";
export { getMimeType } from "./lib/get-mime-type";
export { serveStaticFile } from "./logic/server/serve-static";
export { type WorkspaceInput } from "./machines/workspace";
export { type MemoryLevel } from "./machines/page-lifetime";
export type { WorkspaceRouter } from "./rpc";
export { isReportableRPCError, RPC_ERROR_CODES } from "./rpc/report-policy";
export { type HostClient } from "./lib/workspace-host/host-router";
export {
  type CopierService,
  type HostSetupService,
  type HostTree,
  type InboxBatch,
  type InboxMessage,
  type LayoutMarksService,
  type LogsService,
  type MainServices,
  type MainState,
  type ProcessesService,
  type ShellService,
  type StartValues,
} from "./lib/workspace-host/protocol";
export { stampInboxSeq } from "./lib/workspace-host/inbox-barrier";
export {
  type ConfigFromMain,
  serveConfigAsMain,
} from "./lib/workspace-host/main-contract";
export { copierServiceOf } from "./lib/workspace-host/main-contract/copier";
export { loginShellAnswered, shellPathReady } from "./lib/login-shell-path";
export { programSearchPath } from "./lib/program-search-path";
export { installedRoute } from "./lib/system-proxy";
export { type MainStateSource } from "./lib/workspace-host/main-state";
export {
  type BrowserState,
  browserStateOf,
} from "./lib/workspace-host/main-state/browser";
export {
  type CredentialsState,
  credentialsStateOf,
} from "./lib/workspace-host/main-state/credentials";
export {
  type FilesState,
  filesStateOf,
} from "./lib/workspace-host/main-state/files";
export {
  type HostedState,
  hostedStateOf,
} from "./lib/workspace-host/main-state/hosted";
export {
  type ModelsState,
  modelsStateOf,
} from "./lib/workspace-host/main-state/models";
export {
  type PreferencesState,
  preferencesStateOf,
} from "./lib/workspace-host/main-state/preferences";
export {
  tabHostReads,
  type TabHostState,
} from "./lib/workspace-host/main-state/tab-host";
export {
  rethrowWireErrors,
  throwWireErrors,
} from "./lib/workspace-host/wire-error";
export {
  processExists,
  terminateProcess,
  terminateSubprocessTree,
} from "./lib/subprocess-tree";
export {
  applyMapChanges,
  type MapChanges,
} from "./lib/workspace-host/map-changes";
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
export {
  type PlatformSearchRefusal,
  type WebSearchClient,
  WebSearchResponseSchema,
  WEB_SEARCH_CANCELED,
} from "./schemas/web-search";
export {
  type BrowserConfig,
  type BrowserEvent,
  type HumanCheckReason,
  type JudgedDocument,
  type PageLayout,
  type TabSound,
  type TabSoundNews,
  type WindowCamera,
  type BrowserTarget,
  type BrowserTargetId,
  BrowserTargetIdSchema,
  browserTargetOf,
  browserTargetOrNull,
  type VisitId,
  VisitIdSchema,
  parseBrowserTargetId,
  type TablessPage,
  type WorkspaceConfig,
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
