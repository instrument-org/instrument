import { findInstalledMacApps } from "@/electron-main/lib/file-open-target";
import {
  putBackJournaled,
  trashJournaled,
} from "@/electron-main/lib/trash-journaled";
import { PACKAGED_RESOURCES } from "@instrument-org/shared";
import { writeTabGroupsFileNow } from "@/electron-main/windows/tab-groups-file";
import { isChatInFront } from "@/electron-main/lib/agent-completion-notifications";
import { agentSettings } from "@/electron-main/lib/agent-settings";
import { windowCamera } from "@/electron-main/windows/window-camera";
import {
  agentChatTab,
  answerAgentTabAsk,
} from "@/electron-main/windows/agent-tab-asks";
import {
  appWindowForChat,
  getAppWindows,
} from "@/electron-main/windows/app-window";
import {
  isHostedFeatureAvailable,
  isPlatformSearchForEveryModel,
} from "@/electron-main/lib/hosted-features";
import {
  browserHasSiteData,
  browserSites,
} from "@/electron-main/browser-view/browser-sites";
import { approximateLocation } from "@/electron-main/platform-api/location";
import { preferredAcceptLanguage } from "@/electron-main/lib/user-agent";
import { systemCountry } from "@/electron-main/lib/system-country";
import {
  leavePagesForQuit,
  pageDialogs,
} from "@/electron-main/browser-view/page-dialogs";
import { personHistory } from "@/electron-main/browser-view/person-history";
import { lookUpSentLinkTitles } from "@/electron-main/browser-view/link-titles";
import {
  applyDraftOpsInMain,
  saveUnsavedDrafts,
} from "@/electron-main/drafts/serve-drafts";
import { removeChatBookmarks } from "@/electron-main/bookmarks/remove-chat-bookmarks";
import { startAppSignInChecks } from "@/electron-main/lib/app-sign-in-check";
import { guideStepOf } from "@/electron-main/browser-view/page-guides";
import { hostedLimiter } from "@/electron-main/lib/hosted-limiter";
import { recordPlatformRefusal } from "@/electron-main/lib/platform-refusals";
import { reportUnseenError } from "@/electron-main/lib/report-unseen-error";
import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import {
  getWorkspaceFeatures,
  getWorkspacePreferences,
  keepsHistory,
} from "@/electron-main/stores/workspace/preferences";
import { tablessPages } from "@/electron-main/stores/workspace/tabless-pages";
import {
  refreshExpiredTokens,
  replaceRefusedToken,
} from "@/electron-main/lib/chatgpt-account";
import {
  refreshExpiredGrokTokens,
  replaceRefusedGrokToken,
} from "@/electron-main/lib/grok-account";
import {
  getAIProviderConfigs,
  unavailableProviderConfigIds,
} from "@/electron-main/lib/get-ai-provider-configs";
import { writeDeviceStatusClosed } from "@/electron-main/lib/device-status";
import { sendRecordsAndStop } from "@/electron-main/lib/quit-records";
import { getSignedInUser } from "@/electron-main/lib/get-signed-in-user";
import { CLOUD_FILE_CHECKS } from "@/electron-main/lib/dataless";
import {
  finderEntries,
  macAppAccess,
  macAppsServerPath,
  macHelperBinPath,
  macosPromptOnScreen,
  requestDownload,
  seatbeltHelperPath,
  resolveAlias,
} from "@/electron-main/lib/mac-native";
import {
  isQuitApproving,
  isQuitByPerson,
  isQuitGuardForcedInDev,
  requestQuit,
  startQuit,
} from "@/electron-main/lib/quit";
import { diskModelCache } from "@/electron-main/stores/machine/model-cache";
import { diskImageModelCache } from "@/electron-main/stores/machine/image-model-cache";
import { imageModelURIForUse } from "@/electron-main/lib/image-model";
import { diskVideoModelCache } from "@/electron-main/stores/machine/video-model-cache";
import { videoModelURIForUse } from "@/electron-main/lib/video-model";
import { workspaceModelRoutes } from "@/electron-main/stores/workspace/state";
import { ensureForegroundWindowVisible } from "@/electron-main/windows/ensure-foreground-visible";
import {
  FINISH_BEFORE_LEAVING_MS,
  finishBeforeLeaving,
} from "@/electron-main/windows/finish-before-leaving";
import { getForegroundWindow } from "@/electron-main/windows/foreground";
import {
  runScheduledChatNow,
  scheduledChatsQuitStops,
} from "@/electron-main/schedules/start-schedules";
import { getResourcePath } from "@/electron-main/lib/resource-path";
import { is } from "@electron-toolkit/utils";
import { aiGatewayApp } from "@instrument-org/ai-gateway";
import createHtmlToMarkdownWorker from "@instrument-org/workspace/html-to-markdown-worker?nodeWorker";
import createOfficeTextWorker from "@instrument-org/workspace/office-text-worker?nodeWorker";
import createPdfPagesWorker from "@instrument-org/workspace/pdf-pages-worker?nodeWorker";
import {
  attachChats,
  BACKGROUND_PROCESS_TEARDOWN_MS,
  closeAllAgentBrowserSessions,
  type DeviceId,
  ensurePythonBase,
  keptDeletions,
  killAllBackgroundProcesses,
  linkOfficeIfInstalled,
  loadChatIndex,
  localRecordsLayout,
  lookAgainAtBundledMacApps,
  prepareBundledSkills,
  setBashWorkerFactory,
  stopBashWorker,
  setHtmlToMarkdownWorkerFactory,
  setOfficeTextWorkerFactory,
  setPdfWorker,
  setWorkspaceInFront,
  startRecordArrivals,
  nextMessageSettingChanged,
  STOP_AGENTS_FOR_QUIT_MS,
  stopAgentsForQuit,
  stopRecordArrivals,
  chatRecords,
  warmBashWorker,
  workspaceMachine,
  workspaceRouter,
  registerInstalledApps,
  removeUnusedSkillEnvironments,
} from "@instrument-org/workspace/electron";
import { call } from "@orpc/server";
import { app, BrowserWindow, dialog, shell } from "electron";
import ms from "ms";
import path from "node:path";
import { noop } from "radashi";
import { createActor, fromPromise } from "xstate";

import { getBrowserViewManager } from "../browser-view/manager";
import { flushKeptState } from "../stores/workspace/kept-state";
import { writeSessionCookies } from "../browser-view/session-cookies";
import { searchWeb } from "../platform-api/web-search";
import { pagePictures, pdfOfPage } from "./print-preview";
import { printSilently } from "./print-silently";
import { effectiveDefaultModelURI } from "./set-default-model";
import { recordInstalledUpdate } from "./actions";
import { createAppsConfig, rememberAppsReady } from "./apps";
import { timeBootStep } from "./boot-timing";
import { startBashWorker } from "./bash-worker";
import { captureFor, captureServerException } from "./capture-server-exception";
import { isDictationInProgress } from "./dictation-in-progress";
import { logger } from "./electron-logger";
import {
  getUserDataDir,
  getWorkspaceFolder,
  workspaceInAppData,
  workspaceMachineDir,
  workspaceWorkFoldersDir,
} from "./get-workspace-folder";
import { unchosenOutputFolder, workspaceDbFileOf } from "./workspaces";
import { upgradeWorkspace, upgradeWorkspaceStores } from "./upgrade-workspace";
import { startGettingStarted } from "../getting-started/make-getting-started";
import { mayAskForFeedback } from "./feedback-question";
import { ensureOutputFolderIcon } from "./output-folder-icon";
import { isRefusedFile } from "./refused-files";
import {
  BROWSER_SESSIONS_CLOSE_MS,
  PAGES_CLOSE_MS,
  quitMachine,
} from "./quit-machine";
import { quitPrompt, runningJobNames } from "./quit-prompt";
import { runningDownloadNames } from "@/electron-main/browser-view/download-list";
import { getRegistryDir } from "./registry-dir";
import { armQuitWatchdog } from "./quit-watchdog";
import { startRecordsCopier } from "./records-copier";
import { startWorkspaceHost } from "./workspace-host";
import { HOST_SHUTDOWN_WAIT_MS } from "./workspace-host-supervisor";
import { noteRecordsLookedOnce } from "./setup-facts";
import { quitExitCode } from "./relaunch";
import { getRuntimeDir, removeFormerRuntime } from "./runtime-dir";
import { windowsDriveNames } from "./windows-drives";
import {
  getMxcExecPath,
  getPNPMBinPath,
  getUutilsDir,
  getUvBinPath,
} from "./setup-bin-directory";

/**
 * What quit teardown allows the skills watcher on top of the slowest thing it
 * waits for. Enough that a background process taking its whole grace period
 * does not spend the watcher's budget as well.
 */
const QUIT_TEARDOWN_SLACK_MS = ms("2 seconds");
/** How long the records copier gets at the quit to send what was just written. */
const QUIT_FLUSH_MS = ms("1 second");
// Killing background processes is the slowest step, and its bound is derived
// rather than restated here: a hand-picked number would go quietly wrong the
// next time the termination grace moves. A logout or shutdown waits on it too,
// and systemd gives a stopping session 90 s by default before it kills what is
// left.
const QUIT_TEARDOWN_MS =
  FINISH_BEFORE_LEAVING_MS +
  STOP_AGENTS_FOR_QUIT_MS +
  BROWSER_SESSIONS_CLOSE_MS +
  PAGES_CLOSE_MS +
  BACKGROUND_PROCESS_TEARDOWN_MS +
  QUIT_TEARDOWN_SLACK_MS +
  QUIT_FLUSH_MS +
  HOST_SHUTDOWN_WAIT_MS;
/** What the watchdog gives `app.exit` past teardown's own deadline. */
const QUIT_WATCHDOG_SLACK_MS = ms("5 seconds");
const UNPACKAGED_SYSTEM_SKILLS_DIR = path.resolve(
  import.meta.dirname,
  "../../../../packages/workspace/system-skills",
);
export async function createWorkspaceActor(deviceId: DeviceId) {
  const rootDir = getWorkspaceFolder();

  // The layout upgrade runs only on a workspace in the app's own data
  // (`upgradeWorkspace`), which is also the only one that ever held 1.x
  // tasks.
  const inAppData = workspaceInAppData();
  await timeBootStep("upgradeWorkspace", () =>
    upgradeWorkspace({ deviceId, inAppData, rootDir }),
  );

  // Every agent shell runs in one process of its own, so neither a long walk
  // nor running out of memory there reaches the window, unless
  // INSTRUMENT_BASH_WORKER=0.
  setBashWorkerFactory(startBashWorker);
  warmBashWorker();
  // Pages web_fetch reads turn into Markdown in a thread, under a time limit.
  setHtmlToMarkdownWorkerFactory(createHtmlToMarkdownWorker);
  setOfficeTextWorkerFactory(createOfficeTextWorker);
  setPdfWorker({
    start: createPdfPagesWorker,
    wasmPath: getResourcePath("vendor", "pdfium.wasm"),
  });
  registerInstalledApps(findInstalledMacApps);

  // Before anything opens a chat or a synced store: the workspace's records
  // are read and written in the local copy, which the copier keeps in step
  // with the workspace folder.
  const recordsCopier = startRecordsCopier({ deviceId, rootDir });
  // What setup reads of the chats waits on the copier's first look, before
  // which a first launch's local copy has none of them.
  void recordsCopier.lookedOnce().then(noteRecordsLookedOnce);
  // The workspace's own process, hosting nothing yet: only behind its
  // Developer flag, so a run without it pays no memory for one.
  const workspaceHost = getWorkspaceFeatures().workspace_process
    ? startWorkspaceHost()
    : undefined;

  // Read before the actor publishes the workspace config, which every use of
  // the chat index needs, so each one after it answers from memory.
  await timeBootStep("loadChatIndex", () =>
    loadChatIndex(localRecordsLayout(workspaceMachineDir()).chatsDir, {
      kept: keptDeletions(workspaceDbFileOf(workspaceMachineDir())),
    }),
  );

  const browserViewManager = getBrowserViewManager();

  const actor = createActor(workspaceMachine, {
    input: {
      aiGatewayApp,
      apps: createAppsConfig(),
      appSettings: agentSettings,
      appVersion: app.getVersion(),
      browser: browserViewManager.browser,
      windowForChat: appWindowForChat,
      answerTabAsk: answerAgentTabAsk,
      chatTabOf: agentChatTab,
      tablessPages,
      windowCamera,
      captureException: captureFor("workspace"),
      deviceId,
      ...(process.platform === "win32"
        ? { driveNames: windowsDriveNames }
        : {}),
      ensureOutputFolderIcon,
      finderEntries,
      resolveAlias,
      // Files refuses what the viewers' file channel refuses, by one rule.
      isRefusedFile: (hostPath) => isRefusedFile(hostPath),
      ...(process.platform === "darwin"
        ? {
            macAppAccess,
            // The Mac apps' MCP server, run as Node by this executable, so
            // macOS holds the app responsible for it and what it starts.
            macAppsServer: {
              args: [macAppsServerPath()],
              command: process.execPath,
            },
            macosPromptOnScreen,
          }
        : {}),
      macHelperBinPath: macHelperBinPath(),
      seatbeltHelperPath: seatbeltHelperPath(),
      mxcExecPath: getMxcExecPath(),
      programsWithoutSandbox: getMachinePreferences().get(
        "runProgramsWithoutSandbox",
      ),
      getAIProviderConfigs,
      defaultModelURI: effectiveDefaultModelURI,
      imageModelCache: diskImageModelCache,
      imageModelURI: imageModelURIForUse,
      videoModelCache: diskVideoModelCache,
      videoModelURI: videoModelURIForUse,
      getUser: getSignedInUser,
      lookUpSentLinkTitles,
      draftSent: ({ carried, draftId, messageId }) => {
        applyDraftOpsInMain([
          { carried, id: draftId, messageId, type: "sent" },
        ]);
      },
      draftReleased: (draftId) => {
        applyDraftOpsInMain([{ id: draftId, type: "release" }]);
      },
      // This computer's folder, and in it the workspace's: where the
      // folder rules, the browser profile and the apps' servers are, which
      // the agent never reaches.
      userDataDir: getUserDataDir(),
      // In the workspace's machine folder rather than in the workspace: a
      // workspace may sit in a synced folder.
      workspaceDbFile: workspaceDbFileOf(workspaceMachineDir()),
      workspaceMachineDir: workspaceMachineDir(),
      workFoldersDir: workspaceWorkFoldersDir(),
      knownFolders: {
        desktop: app.getPath("desktop"),
        documents: app.getPath("documents"),
        downloads: app.getPath("downloads"),
        music: app.getPath("music"),
        pictures: app.getPath("pictures"),
        videos: app.getPath("videos"),
      },
      modelCache: diskModelCache,
      modelRoutes: {
        ...workspaceModelRoutes,
        unavailable: unavailableProviderConfigIds,
      },
      nodeExecEnv: {
        // Required to allow Electron to operate as a node process
        // See https://www.electronjs.org/docs/latest/api/environment-variables
        ELECTRON_RUN_AS_NODE: "1",
      },
      // A folder the person picked is where their finished work goes too,
      // and only the app's own data ever held 1.x tasks.
      ...(inAppData
        ? {
            legacyTasks: true,
            outputDir: unchosenOutputFolder(getUserDataDir()),
          }
        : { outputDir: rootDir }),
      // Passwords and sign-ins stay out of every native command's reach.
      nativeSandbox: true,
      hostedLimiter,
      isHostedFeatureAvailable,
      isPlatformSearchForEveryModel,
      isFeatureOn: (feature) => getWorkspaceFeatures()[feature] === true,
      guideStepOf,
      mayAskForRating: mayAskForFeedback,
      mayOfferFeedback: () => getMachinePreferences().get("offerFeedback"),
      mayShareActions: () =>
        getWorkspacePreferences().get("shareActionsWithChats"),
      mayKeepHistory: keepsHistory,
      isChatInFront,
      maySuggestNextMessage: () =>
        getWorkspacePreferences().get("suggestNextMessage"),
      approximateLocation,
      systemCountry: () =>
        getWorkspacePreferences().get("shareRegionWithChats")
          ? systemCountry()
          : undefined,
      acceptLanguage: preferredAcceptLanguage,
      mayScheduleChats: () => getWorkspaceFeatures().scheduled_chats,
      runScheduledChat: runScheduledChatNow,
      readBrowserSites: browserSites,
      browserHasSiteData,
      readPersonHistory: personHistory,
      printing: { pagePictures, pdfOfPage, printSilently },
      pnpmBinPath: getPNPMBinPath(),
      reportPlatformRefusal: recordPlatformRefusal,
      reportUnseenError,
      refreshExpiredCredentials: async (providerConfigId) => {
        await Promise.all([
          refreshExpiredTokens(providerConfigId),
          refreshExpiredGrokTokens(providerConfigId),
        ]);
      },
      replaceRefusedCredential: async (providerConfigId, refusedKey) => {
        const replaced = await Promise.all([
          replaceRefusedToken(providerConfigId, refusedKey),
          replaceRefusedGrokToken(providerConfigId, refusedKey),
        ]);
        return replaced.some(Boolean);
      },
      registryDir: getRegistryDir(),
      rootDir,
      runtimeDir: getRuntimeDir(),
      systemSkillsDir: app.isPackaged
        ? path.join(process.resourcesPath, PACKAGED_RESOURCES.systemSkills)
        : UNPACKAGED_SYSTEM_SKILLS_DIR,
      requestDownload,
      ...CLOUD_FILE_CHECKS,
      // oxlint-disable-next-line no-restricted-properties -- only chat records and work folders, which are in folders nothing syncs
      trashItem: (pathToTrash) => shell.trashItem(pathToTrash),
      onChatRemoved: removeChatBookmarks,
      trashItemUndoably: (at) => trashJournaled(at, { onlyById: true }),
      putBackFromTrash: putBackJournaled,
      documentReader: {
        wasmPath: getResourcePath("vendor", "pdfium.wasm"),
        workerPath: path.join(
          app.getAppPath(),
          "out",
          "main",
          "document-text-worker.js",
        ),
      },
      uvBinPath: getUvBinPath(),
      uutilsDir: getUutilsDir(),
      uutilsOutsideSandbox: true,
      webSearch: searchWeb,
    },
  });
  attachChats(actor);
  getWorkspacePreferences().onDidChange(
    "suggestNextMessage",
    nextMessageSettingChanged,
  );
  await timeBootStep("actor.start", () => actor.start());

  const snapshot = actor.getSnapshot();
  if (snapshot.status === "error") {
    const error = new Error("Failed to create workspace actor", {
      cause: snapshot.error,
    });
    captureServerException(error);
    throw error;
  }

  const workspaceConfig = snapshot.context.config;
  // In the background, once the copier has looked: the upgrades that write
  // the synced stores, against the local copy.
  void upgradeWorkspaceStores({ deviceId, records: recordsCopier, rootDir });
  startGettingStarted({ device: deviceId, records: recordsCopier, rootDir });
  rememberAppsReady();
  recordInstalledUpdate();
  startAppSignInChecks();
  // What another device writes is looked for by the workspace whenever a
  // window comes forward and every minute while one is in front.
  setWorkspaceInFront(BrowserWindow.getFocusedWindow() !== null);
  app.on("browser-window-focus", () => {
    setWorkspaceInFront(true);
    recordsCopier.look();
    // The person may have come back from System Settings.
    void lookAgainAtBundledMacApps();
  });
  app.on("browser-window-blur", () => {
    // After the focus moving to another of the app's windows lands.
    setTimeout(() => {
      if (BrowserWindow.getFocusedWindow() === null) {
        setWorkspaceInFront(false);
      }
    });
  });
  void startRecordArrivals({
    chatsDir: workspaceConfig.chatsDir,
    device: deviceId,
    onError: (error: unknown) => {
      logger.warn("Could not look at another device's chat records", error);
    },
  });
  // In the background: a shell builds its mounts per command, so the bundled
  // skills appear in the shell for the first command after this lands. What
  // the runtime folder replaced goes once its skills are in place, the `bin`
  // links having been made before the workspace started.
  const skillsPrepared = prepareBundledSkills(workspaceConfig);
  skillsPrepared
    .catch((error: unknown) => {
      logger.warn("Could not prepare the bundled skills", error);
    })
    .then(() => removeFormerRuntime())
    .catch((error: unknown) => {
      logger.warn("Could not remove the former runtime folders", error);
    });
  // Only where they were prepared: a skill missing from the folder would
  // read as one no longer installed.
  skillsPrepared.then(
    () =>
      removeUnusedSkillEnvironments().catch((error: unknown) => {
        logger.warn("Could not remove unused skill environments", error);
      }),
    () => undefined,
  );
  // In the background too, so the first chart or spreadsheet a chat makes
  // finds its packages already there. Until it lands, `python` has what
  // `pip` installed; offline, the next chat's first Python use tries again.
  void ensurePythonBase().then((failure) => {
    if (failure) {
      logger.warn("Could not install the base Python packages", failure);
    }
  });
  // The `soffice` a script finds on its PATH, where LibreOffice is
  // installed, since a launch may have made the `bin/` links anew.
  linkOfficeIfInstalled().catch((error: unknown) => {
    logger.warn("Could not link soffice", error);
  });

  // The window a quit's question hangs from: none while the app runs behind
  // its menu bar icon with its windows put away, where a sheet on one would
  // never be seen.
  const visibleForegroundWindow = () => {
    const window = getForegroundWindow();
    return window?.isVisible() ? window : null;
  };

  // Quitting mid-dictation throws away what was said, which the person likely
  // forgot was still recording, so it asks before anything else.
  const confirmQuitWhileDictating = async (): Promise<boolean> => {
    if (!isDictationInProgress()) {
      return true;
    }
    const options: Electron.MessageBoxOptions = {
      buttons: ["Cancel", "Quit"],
      cancelId: 0,
      defaultId: 0,
      detail: "Your dictation will be lost.",
      message: "Quit while dictating?",
      noLink: true,
      type: "warning",
    };
    const parentWindow = visibleForegroundWindow();
    const { response } = await (parentWindow
      ? dialog.showMessageBox(parentWindow, options)
      : dialog.showMessageBox(options));
    return response === 1;
  };

  const countRunningAgents = async () => {
    const { count } = await call(
      workspaceRouter.chats.agentStatus.aliveAgentCount,
      undefined,
      { context: { workspaceConfig, workspaceRef: actor } },
    );
    return count;
  };

  // Warn before stopping the chats at work and the jobs chats left running,
  // and, for a quit a person started, before scheduled chats stop running
  // here.
  // Fails open so a count error never blocks quitting. A chat waiting on the
  // person is not counted: its question is still there at the next launch.
  const confirmQuitWithRunningWork = async (): Promise<boolean> => {
    let chatCount = 0;
    try {
      ({ count: chatCount } = await call(
        workspaceRouter.chats.agentStatus.aliveChatCount,
        undefined,
        { context: { workspaceConfig, workspaceRef: actor } },
      ));
    } catch (error) {
      captureServerException(error);
      return true;
    }

    const prompt = quitPrompt({
      chatCount,
      downloadNames: runningDownloadNames(),
      jobNames: runningJobNames(),
      scheduledCount: isQuitByPerson() ? await scheduledChatsQuitStops() : 0,
    });
    if (!prompt) {
      return true;
    }

    const { confirm, ...words } = prompt;
    const options: Electron.MessageBoxOptions = {
      ...words,
      buttons: ["Cancel", confirm],
      cancelId: 0,
      defaultId: 0,
      noLink: true,
      type: "warning",
    };

    // Parent the dialog on the window that is being closed so it is
    // window-modal, rather than a detached app-modal box that can end up behind
    // the window it is asking about.
    const parentWindow = visibleForegroundWindow();
    const { response } = await (parentWindow
      ? dialog.showMessageBox(parentWindow, options)
      : dialog.showMessageBox(options));

    return response === 1;
  };

  startQuit(
    quitMachine.provide({
      actions: {
        announce: (_, { stage }) => {
          logger.info(`Quit teardown: ${stage}`);
        },
        armWatchdog: () => {
          armQuitWatchdog(QUIT_TEARDOWN_MS + QUIT_WATCHDOG_SLACK_MS);
        },
        exit: () => {
          actor.stop();
          // Where teardown ran out before the host shut down. Were this
          // thread stuck, the quit watchdog ends main and the host's own
          // watch on main ends it.
          workspaceHost?.kill();
          // app.exit skips everything after it, so what the windows wrote in
          // the last moments goes to disk here: the tab groups and status
          // too, where the teardown ran out before the copier's last send.
          flushKeptState();
          saveUnsavedDrafts();
          writeTabGroupsFileNow();
          writeDeviceStatusClosed();
          app.exit(quitExitCode());
        },
        reportAgentsStopTimeout: () => {
          captureServerException(new Error("Agents still at work on quit"));
        },
        reportBrowserSessionsTimeout: () => {
          captureServerException(
            new Error("agent-browser close --all timed out on quit"),
          );
        },
        reveal: ensureForegroundWindowVisible,
        teardownBrowserViews: () => {
          browserViewManager.teardown();
        },
      },
      actors: {
        approve: fromPromise(() => {
          // Dev hot reload quits the app (SIGTERM -> before-quit) on every
          // main-process rebuild. Skip the running-agents prompt in dev so a
          // reload is never blocked waiting on a dialog nobody sees, which would
          // strand the old instance while electron-vite launches a new one.
          // Teardown still runs. The App states debug page can opt back in to exercise the
          // prompt deliberately.
          if (is.dev && !isQuitGuardForcedInDev()) {
            return Promise.resolve(true);
          }
          // Then each page that holds its close up asks whether to leave in its
          // tab, one at a time, as Chromium does on quit.
          quitWaitingOn = "dictation";
          return confirmQuitWhileDictating()
            .then((quit) => {
              quitWaitingOn = "running work";
              return quit && confirmQuitWithRunningWork();
            })
            .then((quit) => {
              quitWaitingOn = "pages asking to leave";
              return quit && browserViewManager.askBeforeClosingPages("all");
            })
            .finally(() => {
              quitWaitingOn = null;
              quitAsksAgain = 0;
            });
        }),
        closeBrowserSessions: fromPromise(() => closeAllAgentBrowserSessions()),
        closePages: fromPromise(() => browserViewManager.closePagesForQuit()),
        finishWindows: fromPromise(() => {
          browserViewManager.saveHistoriesForQuit();
          return finishBeforeLeaving(
            getAppWindows().map((window) => window.webContents),
          );
        }),
        stopAgents: fromPromise(() =>
          stopAgentsForQuit(actor).catch((error: unknown) => {
            captureServerException(error);
          }),
        ),
        stopServices: fromPromise(async () => {
          // Agent-started servers and watchers outlive the turn that started
          // them, so quitting is what ends them.
          await killAllBackgroundProcesses().catch(noop);
          stopBashWorker();
          stopRecordArrivals();
          // Encrypted, which takes a turn the exit doesn't have. The pages
          // are closed by now, so no site changes a cookie after this.
          await writeSessionCookies();
          // Last, so what the agents wrote as they stopped is on disk: every
          // chat's records are landed and synced before the process goes.
          await chatRecords()
            .dispose()
            .catch((error: unknown) => {
              captureServerException(error);
            });
          // The workspace's records are on this computer already, and the
          // next launch's copier sends what this one had not, so the copier
          // gets a moment to send what was just written, this device's last
          // tab groups and closed status among it, and is then ended: a
          // write the sync service holds up never holds up the quit.
          await sendRecordsAndStop(
            recordsCopier,
            [writeTabGroupsFileNow, writeDeviceStatusClosed],
            QUIT_FLUSH_MS,
          );
          // Asked to shut down, given a moment, then killed.
          await workspaceHost?.stop(HOST_SHUTDOWN_WAIT_MS);
        }),
      },
      delays: {
        agentsStop: STOP_AGENTS_FOR_QUIT_MS,
        teardown: QUIT_TEARDOWN_MS,
      },
    }),
    {
      // Throws when the agents cannot be counted, which a quit nobody asked
      // for reads as busy.
      runningWork: async () => ({
        agents: await countRunningAgents(),
        dictating: isDictationInProgress(),
        downloads: runningDownloadNames().length,
        jobs: runningJobNames().length,
      }),
    },
  );

  /** What the quit's approval waits on now, for the log of a quit asked again. */
  let quitWaitingOn: string | null = null;
  /** How many times the quit was asked again during this approval. */
  let quitAsksAgain = 0;
  /** Asks again past the first with nothing answered, at which a waiting quit is reported. */
  const QUIT_ASKS_REPORTED = 3;

  app.on("before-quit", (e) => {
    // Always intercept; the teardown ends in app.exit. A second quit during
    // shutdown must not bypass preventDefault and skip cleanup.
    e.preventDefault();
    // Cmd+Q again while a page asks whether to leave for this quit is its
    // Leave Page. Asked again while the quit waits on anything else, it
    // says what, and a quit still waiting after several asks is reported.
    if (isQuitApproving()) {
      const left = leavePagesForQuit(pageDialogs);
      quitAsksAgain += 1;
      logger.info(
        `Quit asked again while waiting on ${quitWaitingOn ?? "approval"}; answered Leave Page for ${left} page(s)`,
      );
      if (left === 0 && quitAsksAgain === QUIT_ASKS_REPORTED) {
        captureServerException(
          new Error(
            `Quit asked ${QUIT_ASKS_REPORTED} more times while waiting on ${quitWaitingOn ?? "approval"}`,
          ),
        );
      }
    }
    requestQuit();
  });

  return {
    actor,
    recordsCopier,
    workspaceConfig,
  };
}

/**
 * Bring what earlier builds kept apart into the workspace's `workspace.db`
 * before the workspace opens it. Every workspace, wherever it is kept; a
 * failure must not block boot.
 */
