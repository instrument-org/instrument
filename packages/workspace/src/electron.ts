// What the desktop app's main process loads from the workspace once its first
// window is up, with what it loads before that (`./launch`).
export * from "./launch";
export { actionLog, newestActionIn, recordAction } from "./lib/actions/log";
export { modelWords } from "./lib/actions/model-words";
export {
  readActions,
  readActionsNewestFirst,
  REPEAT_WINDOW_MS,
} from "./lib/actions/read";
export {
  type Action,
  ActionSchema,
  type ActionInput,
  type HistoryAction,
  type LoggedAction,
  LoggedActionSchema,
} from "./lib/actions/schema";
export { ActivityFilterSchema } from "./lib/activity/schema";
export { noteConnection } from "./lib/connection-drops";
export {
  LOCAL_NETWORK_RULES_PATH,
  type LocalNetworkAccess,
  readLocalNetworkAccess,
} from "./lib/mac-local-network";
export { recordChanges } from "./lib/record-changes";
export {
  activityCsv,
  clearOwnActivity,
  countOwnActivity,
  removeOwnActivity,
} from "./lib/activity/store";
export {
  closeAgentBrowserSessionsOfEndedApps,
  closeAllAgentBrowserSessions,
} from "./lib/agent-browser-cleanup";
export {
  type AppCatalogEntry,
  catalogEntryIconApp,
  isDesktopAppOnly,
  isOfferedOn,
  catalogEntryMcpEndpoint,
  catalogEntrySupportsApiKey,
  catalogEntryForApp,
  catalogKeyHelp,
  applyServedAppCatalog,
  findCatalogEntry,
  getAppCatalog,
  searchAppCatalogByMeaning,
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
export { appSteps, stepUndoneAfterFailedCall } from "./lib/apps/app-steps";
export { wayOfApp } from "./lib/apps/app-way";
export { registerInstalledApps } from "./lib/apps/step-probes";
export { type AppSetting, type AppSettings } from "./lib/app-settings";
export { type AppEvent, appChanged } from "./lib/apps/changed";
export { parseRecordFileName } from "./lib/records/file-names";
export {
  accountSignedIn,
  type MediaSession,
  videoProviderConnected,
} from "./lib/chat/sign-in-wake";
export { chatWorkingIn, isDrivenByWorkingAgent } from "./lib/chat/driven-tabs";
export {
  emptyLeftOnPage,
  frameAutoAttach,
  type LeftOnPage,
  noteLeftOnPage,
  RELEASED_ON_LEAVING,
  TEARDOWN_RESETS,
  undoLeftOnPage,
} from "./logic/server/routes/cdp-bridge";
export { isPageWork } from "./logic/server/routes/cdp-task-bridge";
export {
  type AccountCheck,
  checkAccountWithRequest,
  readAccountCheckFailure,
} from "./lib/check-account";
export {
  type AppConnection,
  AppConnectionSchema,
  type AppConnectionStore,
  isConnected,
  nameAppAccount,
  readConnection,
  recordConnection,
  recordSiteSeen,
  type SignInEnd,
  type SignInOpensIn,
} from "./lib/apps/connection";
export { isWebAppAddress } from "./lib/apps/app-address";
export {
  commandSignInFor,
  isServicesOnlyApp,
} from "./lib/apps/command-sign-ins";
export { computerName, waitInChat } from "./lib/chat/asks";
export { computerPlaces } from "./lib/chat/computer-places";
export {
  type AppManifest,
  type AppSlug,
  AppSlugSchema,
  isMcpManifest,
} from "./lib/apps/manifest";
export { requireAppKeys } from "./lib/apps/credential-origin";
export { appKeySlots, type GivenKey } from "./lib/apps/keys";
export { unsendableKey } from "./lib/apps/request";
export {
  callMcpTool,
  listMcpTools,
  withMcpClient,
} from "./lib/apps/mcp/client";
export { mcpConnectionConfig } from "./lib/apps/mcp/connection-config";
export {
  describeLocalLaunch,
  removeLocalServer,
} from "./lib/apps/mcp/local-server";
export {
  beginMcpOAuth,
  cancelMcpOAuth,
  completeMcpOAuth,
  isPendingAppUpdate,
  pendingAppUpdate,
  pendingMcpOAuthSlug,
} from "./lib/apps/mcp/oauth-flow";
export { type McpOAuthStore } from "./lib/apps/mcp/oauth-provider";
export { withAppMcpClient } from "./lib/apps/mcp/run";
export { mcpAuthProviderForCommand } from "./lib/apps/mcp/tool-auth";
export {
  credentialOrigin,
  type OriginBound,
  boundTo,
  type StoredAppCredential,
  type StoredAppKey,
} from "./lib/apps/origin-bound";
export { checkAppSignIns } from "./lib/apps/sign-in-lost";
export {
  computersConnectedOn,
  connectedElsewhereClauses,
  signInsOn,
} from "./lib/apps/elsewhere";
export { publishAppSignIns } from "./lib/apps/connection";
export { appHomeFor, appSiteFor } from "./lib/apps/site";
export {
  DIRECTORY_ICON_FILE_PATTERN,
  DIRECTORY_ICONS_DIR_NAME,
  readDirectoryIcons,
} from "./lib/apps/directory-icon";
export { findAppIcon } from "./lib/apps/icon";
export {
  catalogEntryLocalServer,
  catalogOtherWays,
  directoryKeyWay,
  setUpAgainIfUnreachable,
  setUpFromDirectory,
  setUpSite,
  switchWayIn,
} from "./lib/apps/set-up";
export {
  catalogSignInKind,
  catalogWayIn,
  offersAnotherAccount,
} from "./lib/apps/way-in";
export {
  askMacosForBundledApp,
  bundledMacApp,
  connectionsAsMacosSays,
  lookAgainAtBundledMacApps,
  macosRefusalError,
} from "./lib/apps/mac-app";
export {
  AccountNameRefused,
  addAppToWorkspace,
  addServicesToSetUp,
  APP_NAME_MAX_LENGTH,
  AppRenameRefused,
  dropServiceToSetUp,
  listApps,
  listServicesToSetUp,
  loadApp,
  readAppGuide,
  removeApp,
  renameApp,
} from "./lib/apps/store";
export { shownAppName } from "./lib/apps/app-file";
export { grokPlanSignedInHere, grokPlanSwitchedOnHere } from "./lib/apps/x-app";
export { isXApp } from "./lib/apps/x-site";
export { type AppTestReport, runAppTest } from "./lib/apps/test-app";
export {
  appUpdate,
  appUpdateEnded,
  endedAppUpdate,
} from "./lib/apps/update-connection";
export {
  BACKGROUND_PROCESS_TEARDOWN_MS,
  killAllBackgroundProcesses,
  listRunningBackgroundProcesses,
} from "./lib/background-processes";
export {
  type BashWorker,
  type BashWorkerFactory,
  setBashWorkerFactory,
  stopBashWorker,
  warmBashWorker,
} from "./lib/bash-worker/client";
export {
  fromWireError,
  type FromWorker,
  GRANTED_PORT_ARGUMENT,
  type ShellPortGrant,
  type ToWorker,
  type WireError,
} from "./lib/bash-worker/protocol";
export { CdpCommandTimeoutError } from "./lib/cdp-command-timeout-error";
export { setHtmlToMarkdownWorkerFactory } from "./lib/html-to-markdown/convert";
export { createTabGuestTarget, openTabGuest } from "./lib/open-tab-guest";
export {
  runningScriptAskedFor,
  scriptStillRunningMessage,
} from "./lib/running-page-script";
export {
  type CdpMethod,
  cdpMethodsHandled,
  isKnownCdpMethod,
} from "./lib/cdp-methods";
export { MAX_SCREENSHOT_PIXELS } from "./lib/shell-commands/agent-browser-screenshot-cut";
export { FFMPEG_PATH, FFPROBE_PATH } from "./lib/ffmpeg";
export { SEVEN_ZIP_PATH } from "./lib/seven-zip";
export { findAvailableName } from "./lib/find-available-name";
export {
  migrateWorkspaceLayout,
  renameChatDatabases,
  type WorkspaceLayoutMigration,
} from "./lib/migrate-workspace-layout";
export { makeHeldLegacyProjects } from "./lib/migrate-legacy-tasks";
export { type ChatRecordsSplit } from "./lib/split-chat-records";
export {
  markedWhereNoSettings,
  moveProjectFolders,
} from "./lib/permissions/move-project-folders";
export { adoptProjectFolders } from "./lib/chat/adopt-project-folders";
export { restoreProjectNames } from "./lib/chat/restore-project-names";
export { projectFoldersAdopted } from "./lib/chat/project-folders-file";
export { attachChats } from "./lib/chat/attach";
export {
  createProject,
  listProjects,
  projectDetails,
  updateProject,
} from "./lib/chat/projects";
export {
  STOP_AGENTS_FOR_QUIT_MS,
  stopAgentsForQuit,
} from "./lib/chat/stop-for-quit";
export { prepareBundledSkills } from "./lib/prepare-bundled-skills";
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
  KEY_FOLDER_NAMES,
  type KeyFolderName,
  LEGACY_TASK_DB_FILE_NAME,
  TASKS_DIR_NAME,
} from "./constants";
export {
  type ChatConversion,
  convertWorkspaceChats,
  type WorkspaceConversion,
} from "./lib/records/convert/convert-chat";
export { convertChatSettingsFiles } from "./lib/records/convert/convert-chat-settings";
export { chatModelURI, chatSchedule } from "./lib/chat-settings";
export { lastScheduledRunDue } from "./lib/schedule/last-run";
export {
  lastRunTimeBetween,
  nextRunTimes,
  runTimes,
} from "./lib/schedule/run-times";
export {
  type RunVerdict,
  scheduledRunVerdict,
} from "./lib/schedule/run-verdict";
export { runTitle } from "./lib/schedule/schedule-words";
export { type Schedule, ScheduleSchema } from "./schemas/schedule";
export { type Stopper } from "./schemas/stop-notice";
export { SCHEDULED_RUN_NUDGES } from "./model-text/notes/scheduled-run-model-text";
export { enqueueWake } from "./lib/chat/wake-queue";
export { type DraftsSettled, settleDrafts } from "./lib/drafts/boot";
export {
  type DraftMessage,
  draftMessagesIn,
  type DraftToSettle,
  type SentDraftsSettled,
  settleSentDrafts,
} from "./lib/drafts/send";
export { writeDataDirReadme } from "./lib/data-dir-readme";
export { DocumentChangedError } from "./lib/document-changed-error";
export { createEventStream } from "./lib/event-stream";
export { type MemoriesMoved, moveMemoriesToFolder } from "./lib/memory/move";
export { listMemories, memoryDir } from "./lib/memory/store";
export { type FolderMoved } from "./lib/move-out-of-data-dir";
export { moveSkillsToFolder, type SkillsMoved } from "./lib/skills-move";
export { settleKeyFolderCase } from "./lib/key-folder-case";
export {
  convertProjectsToProjectFiles,
  type ProjectFilesConverted,
  moveProjectsToFolder,
  type ProjectsMoved,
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
  readDeviceName,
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
  DEVICE_STATUS_FILE_NAME,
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
export { setWorkspaceInFront } from "./lib/in-front";
export {
  startRecordArrivals,
  stopRecordArrivals,
} from "./lib/records/take-arrivals";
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
export {
  installedRecordsCopier,
  installRecordsCopier,
  runningDevicesFolder,
} from "./lib/local-records/held-copies";
export { CopierClient } from "./lib/local-records/copier-client";
export { type CopyStatus } from "./lib/local-records/copier-protocol";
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
export { ensurePythonBase } from "./lib/python-base";
export { linkOfficeIfInstalled } from "./lib/office/run";
export { linkDarklineIfInstalled } from "./lib/darkline/install";
export { lastBrowserAgentActivity } from "./lib/browser-agent-activity";
export { notePageOpenedTab } from "./lib/chat/popup-tabs";
export { notePageDownload } from "./lib/chat/page-downloads";
export { ownFolder } from "./lib/own-file";
export {
  notePageRefusedPicker,
  type PagePicker,
} from "./lib/chat/page-pickers";
export {
  notePersonUsedTab,
  USE_MARK_RETRY_MS,
} from "./lib/chat/person-used-tabs";
export { type BrowserSite } from "./schemas/browser-site";
export { WINDOW_ID } from "./schemas/window-id";
export {
  appCatalogChanges,
  appListChanges,
  chatSettles,
  taskAskOpens,
  turnEnds,
  turnEndsElsewhere,
} from "./lib/host-events";
export {
  type Chat,
  chatAskStatesOf,
  chatIsWorking,
  listChats,
  settleIsNews,
} from "./lib/chat/chats";
export { liveChatList } from "./lib/chat/live-chat-list";
export { FILES_FENCE } from "./lib/parse-files-block";
export { MESSAGE_FENCE, parseMessage } from "./lib/parse-message";

export { getBrowserSessionDir } from "./lib/chat-dir-utils";
export {
  chatDir,
  chatIds,
  loadChatIndex,
  withholdChats,
} from "./lib/record-folders";
export { workDir } from "./lib/work-dir";
export {
  outputFolderPath,
  setOutputFolderHere,
} from "./lib/chat/output-folder";
export {
  chatDeveloperDetailsText,
  chatForAgentText,
  chatPlaces,
} from "./lib/chat/chat-for-agent";
export { watchFolder } from "./lib/folder-watch";
export { chatSessions, chatStartedWithApp, chatTitle } from "./lib/chat-info";
export { osName } from "./lib/get-system-info";
export { getMimeType } from "./lib/get-mime-type";
export { serveStaticFile } from "./logic/server/serve-static";
export {
  type WorkspaceActorRef,
  type WorkspaceEvent,
  type WorkspaceInput,
  workspaceMachine,
} from "./machines/workspace";
export { type MemoryLevel } from "./machines/page-lifetime";
export { router as workspaceRouter } from "./rpc";
export { isReportableRPCError, RPC_ERROR_CODES } from "./rpc/report-policy";
export {
  type HostClient,
  hostClientInProcess,
} from "./lib/workspace-host/host-router";
export {
  type InboxBatch,
  type InboxMessage,
  inboxBeforeStart,
} from "./lib/workspace-host/internal/inbox";
export { stampInboxSeq } from "./lib/workspace-host/inbox-barrier";
export { setMainClient } from "./lib/workspace-host/main-client";
export {
  type ConfigFromMain,
  type MainClient,
  mainClientInProcess,
  type MainServices,
  serveConfigAsMain,
} from "./lib/workspace-host/main-contract";
export {
  type CopierService,
  copierServiceOf,
} from "./lib/workspace-host/main-contract/copier";
export { loginShellAnswered, shellPathReady } from "./lib/login-shell-path";
export { programSearchPath } from "./lib/program-search-path";
export { installedRoute } from "./lib/system-proxy";
export {
  type HostSetupService,
  type StartValues,
} from "./lib/workspace-host/main-contract/host-setup";
export { type LayoutMarksService } from "./lib/workspace-host/main-contract/layout-marks";
export {
  type HostLogLine,
  type LogsService,
} from "./lib/workspace-host/main-contract/logs";
export {
  type HostTree,
  type ProcessesService,
} from "./lib/workspace-host/main-contract/processes";
export { type SchedulesService } from "./lib/workspace-host/main-contract/schedules";
export { type ShellService } from "./lib/workspace-host/main-contract/shell";
export {
  type MainState,
  type MainStateSource,
} from "./lib/workspace-host/main-state";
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
  notServedYet,
  notServedYetGroup,
} from "./lib/workspace-host/not-served-yet";
export { startWorkspaceActor } from "./lib/workspace-host/start-workspace-actor";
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
export { openAsks } from "./lib/chat/open-asks";
export { askTargetName, siteOf } from "./lib/permissions/ask-target";
export { isInPasswordsPlace } from "./lib/permissions/places";
export { type Ask } from "./schemas/chat-state";
export type { WorkspaceRPCContext } from "./rpc/base";
export { distinct, liveRead, where } from "./rpc/live-read";
export {
  type AbsolutePath,
  RelativePathSchema,
  WorkspaceFilePathSchema,
} from "./schemas/paths";
export { SessionMessage } from "./schemas/session/message";
export { StoreId } from "./schemas/store-id";
export { type SubdomainPart } from "./schemas/subdomain-part";
export { SubdomainPartSchema } from "./schemas/subdomain-part";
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
  type WebSearchClientResult,
  type WebSearchRequest,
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
  type WindowMask,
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
export {
  allowProgramsWithoutSandbox,
  nativeSandboxOff,
  type SandboxOff,
  simulateSandboxOff,
} from "./lib/native-sandbox";
export {
  BOOKMARKS_NOT_READ,
  BOOKMARKS_READ_WAIT_MS,
} from "./model-text/commands/bookmarks-command";
