/// <reference types="electron-vite/node" />

import "@/electron-main/thread-pool"; // Before anything starts the pool
import "@/electron-main/setup-environment"; // This must be imported next
import { startAuthCallbackServer } from "@/electron-main/auth/server";
import {
  keepClaudeCodeCurrent,
  refreshClaudeAccountStatus,
} from "@/electron-main/lib/claude-account";
import { captureServerException } from "@/electron-main/lib/capture-server-exception";
import { drawCornerDot } from "@/electron-main/lib/dev-dock-icon";
import { logger } from "@/electron-main/lib/electron-logger";
import { startVideoProviderWatch } from "@/electron-main/lib/video-provider-watch";
import { createFilesTogether } from "@/electron-main/lib/files-together";
import {
  inArrivalOrder,
  openOutsideLink,
} from "@/electron-main/lib/outside-links";
import {
  isSetupSettled,
  readSetupState,
  setupStateKnown,
  setupStillAsks,
} from "@/electron-main/lib/setup-state";
import {
  holdPageForSetup,
  startPageAfterSetup,
} from "@/electron-main/lib/page-after-setup";
import { gettingStartedInPlace } from "@/electron-main/getting-started/make-getting-started";
import { keepHostedPage } from "@/electron-main/lib/hosted-page";
import { startFirstStepOf } from "@/electron-main/browser-view/page-guides";
import { startIdleRestart } from "@/electron-main/lib/idle-restart";
import {
  keepsRunning,
  waitsFromLogin,
} from "@/electron-main/tray/keeps-running";
import { keepAutostartCurrent } from "@/electron-main/tray/login-item";
import { comeBack, settleDock } from "@/electron-main/tray/tray";
import { trayHostPresent } from "@/electron-main/tray/tray-host";
import {
  idleRestartTimings,
  relaunchViewOf,
  type RelaunchView,
} from "@/electron-main/lib/idle-restart-policy";
import {
  canRelaunch,
  installStagedUpdateAtFolderStep,
  setRestartUpdater,
  startAgainAfterQuit,
} from "@/electron-main/lib/relaunch";
import {
  canInstallUnattended,
  createStudioAppUpdater,
  isStagedUpdateInstallable,
} from "@/electron-main/lib/update";
import { createApplicationMenu } from "@/electron-main/menus";
import { publisher } from "@/electron-main/rpc/publisher";
import { finishPlacingLeftovers } from "@/electron-main/rpc/routes/files";
import {
  checkRecentVersionBump,
  takeRelaunchMarker,
} from "@/electron-main/lib/launch-notes";
import {
  canSaveKeys,
  KEY_FILE_EXTENSION,
  KEY_STORE_NAMES,
  keyFileName,
  openKeyring,
} from "@/electron-main/lib/key-file";
import { rememberStoreReads } from "@/electron-main/stores/store";
import {
  asksOfAppFiles,
  openAppWindow,
  openNewAppWindow,
  reopenAppWindows,
  restoreAppWindows,
  showFromOutside,
  updateAppWindowBackgroundColor,
  waitingAppWindowAsks,
  windowOnSpace,
} from "@/electron-main/windows/app-window";
import { type AppWindowAsk } from "@/electron-main/windows/app-window-asks";
import { ensureForegroundWindowVisible } from "@/electron-main/windows/ensure-foreground-visible";
import { serveLeaving } from "@/electron-main/windows/finish-before-leaving";
import { getForegroundWindow } from "@/electron-main/windows/foreground";
import { holdNativeForDriving } from "@/electron-main/windows/held-native";
import { startLaunch } from "@/electron-main/windows/launch";
import {
  comeBackAsLeft,
  showHeldWindows,
} from "@/electron-main/windows/on-screen";
import {
  DEV_INSTANCE_COLORS,
  isDevInstanceColor,
} from "@/shared/dev-instance-colors";
import { lastKnownSystemProxyFor } from "@/electron-main/lib/system-proxy";
import { optimizer } from "@electron-toolkit/utils";
import { setClaudeCodeSystemProxy } from "@instrument-org/ai-gateway/electron";
import {
  APP_NAME,
  APP_FLAVOR,
  APP_PROTOCOL,
  outsideLinkOf,
} from "@instrument-org/shared";
import { closeAgentBrowserSessionsOfEndedApps } from "@instrument-org/workspace/programs";
import {
  BrowserWindow,
  app,
  dialog,
  nativeImage,
  nativeTheme,
  powerMonitor,
  session,
} from "electron";

import { serveDrafts } from "./drafts/serve-drafts";
import { serveKeptState } from "./stores/workspace/kept-state";
import { serveTabAsks } from "./stores/workspace/serve-tab-asks";
import { followTabsWithGuests } from "./stores/workspace/tab-guests";
import {
  closePagesNoWindowShows,
  closeTabsOfDownloads,
  placeAgentPopups,
} from "./windows/agent-pages";
import { servePageHost } from "./windows/page-host";
import { serveSetupState } from "./lib/serve-setup-state";
import { adoptSystemSidebarOnce } from "./lib/system-sidebar";
import { serveBookmarks } from "./bookmarks/serve-bookmarks";
import {
  addOutsideLinks,
  addsOutsideLinks,
} from "./outside-links/serve-outside-links";
import { serveRendererExceptions } from "./lib/renderer-exceptions";
import { serveWindowActions } from "./lib/actions";
import {
  configureAppSession,
  waitForPreviousDevInstance,
} from "./lib/app-session";
import { warnIfRunningX64BuildUnderARM64Translation } from "./lib/arm64-translation-warning";
import { logBootMark, timeBootStep, timeBootStepSync } from "./lib/boot-timing";
import { removeCompileCache } from "./lib/compile-cache";
import { mainEnteredAt, readyAt } from "./lib/launch-clock";
import { registerFileDragHandler } from "./lib/file-drag";
import { warmCommonFileOpenTargets } from "./lib/file-open-target";
import { watchMacIconStyle } from "./lib/watch-mac-icon-style";
import { filesInArgv } from "./lib/files-in-argv";
import { takeHandOvers } from "./lib/launch-hand-overs";
import { asksForNewWindow } from "./lib/new-window-task";
import { logGpuStatus } from "./lib/gpu-status";
import { asksToMoveToApplications } from "./lib/move-to-applications";
import { waitForAnswer } from "./lib/startup-stages";
import { startAppCatalog } from "./lib/app-catalog";
import { startModelSettings } from "./lib/model-settings";
import { startFeedbackQuestion } from "./lib/feedback-question";
import { startNotices } from "./lib/notices";
import { sendPendingAutomatically } from "./lib/problem-reports";
import { endedSessionRecorded } from "./lib/register-crash-diagnostics";
import { requestQuitApproval, withdrawQuitApproval } from "./lib/quit";
import {
  whenWorkspaceQuitIsHandled,
  workspaceQuitIsHandled,
} from "./lib/workspace-quit-handled";
import { keepTrapFatal } from "./lib/take-signal";
import { registerUnattendedQuit } from "./lib/unattended-quit";
import { getWorkspaceRefusal } from "./lib/workspace-refusal";
import { getWorkspaceRun } from "./lib/workspace-run";
import {
  openWindowsWhileStarting,
  startBrowserSession,
  startWorkspace,
  whenWorkspaceActorStarted,
} from "./lib/start-workspace";
import { showWorkspaceRefusal } from "./lib/workspace-refusal-window";
import { followHost } from "./lib/follow-host";
import { hostClient, isWorkspaceNotStarted } from "./lib/workspace-host-client";
import { setupBinDirectory } from "./lib/setup-bin-directory";
import {
  serveResolvedTheme,
  watchThemePreferenceAndApply,
} from "./lib/theme-utils";
import { startNetworkStatus } from "./lib/network-status";
import { platformApiQueryClient } from "./platform-api/client";
import { initializeRPC } from "./rpc/initialize";
import { freezeMainOnSignal, startFreezeWatchdog } from "./lib/freeze-watchdog";
import { startSystemPresses } from "./lib/system-presses";
import { noteLoadAfterStall } from "./lib/load-note";
import {
  noteAppInFront,
  watchMainThreadStalls,
} from "./lib/main-thread-stalls";
import {
  AGENT_WORK_NOTE_MS,
  watchMainThreadDelay,
} from "./lib/main-thread-delay";
import { watchProcessCpu } from "./lib/process-cpu";
import { noteBusyPages } from "./browser-view/busy-pages";
import { startPageClocks } from "./browser-view/page-clocks";
import path from "node:path";
import {
  workspaceBrowserDir,
  workspaceKeysDir,
} from "@/electron-main/lib/get-workspace-folder";
import { TAB_SESSION_STORAGE_FILE } from "./browser-view/tab-session-storage";
import { testCopy } from "@instrument-org/workspace/test-copy";

/**
 * Gathers the Finder's files into hand-overs (`createFilesTogether`), made at
 * the first: a file that launches the app arrives before this module has
 * finished evaluating.
 */
let filesTogether: ((hostPath: string) => void) | undefined;

/**
 * How this launch puts its windows up, when not as usual: as an automatic
 * restart left them, or waiting off screen after a launch at login.
 */
let launchView: RelaunchView | undefined;

// Everything handed over from outside goes through the launch, which keeps
// any window from opening before boot has restored the workspace's
// (`windows/launch.ts`).
const launch = startLaunch(
  {
    activate: activateApp,
    comeForward: focusForegroundWindow,
    focusRefusal: () => {
      BrowserWindow.getAllWindows()[0]?.focus();
    },
    log: (line) => {
      logger.scope("launch").info(line);
    },
    // Files arriving one event each (the Finder's several) open together.
    openFiles: (paths) => {
      for (const filePath of paths) {
        openFileTogether(filePath);
      }
    },
    openLink: handleDeepLink,
    openNewWindow: () => openNewAppWindow() !== null,
    restoreWindows: ({ personAsked }) => {
      // A person who asked for the app while it booted gets its windows up
      // in front of them, even on a launch meant to come back as it was left.
      if (personAsked) {
        comeBackAsLeft(undefined);
      }
      restoreAppWindows({ personAsked });
      // Windows waiting off screen leave the app its menu bar icon alone.
      if (!personAsked && launchView === "hidden") {
        void settleDock();
      }
    },
  },
  { refused: getWorkspaceRefusal() !== undefined },
);

// An unpackaged build runs as the stock Electron bundle, so its claim would
// send every link of its scheme to bare Electron. Dev's own scheme is safe to
// claim; a production build run unpackaged must leave the release one alone.
if (app.isPackaged || APP_FLAVOR.kind === "development") {
  app.setAsDefaultProtocolClient(APP_PROTOCOL);
}

// What a launch that starts the app is handed on Windows and Linux.
launch.receive({
  kind: "files",
  paths: filesInArgv(process.argv, { defaultApp: process.defaultApp }),
});
const launchUrl = linkInArgv(process.argv);
if (launchUrl !== undefined) {
  launch.receive({ kind: "link", url: launchUrl });
}

// What the launch was handed before this module loaded, then everything after
// as it comes (`lib/launch-hand-overs.ts`).
takeHandOvers((handOver) => {
  switch (handOver.kind) {
    // The app launched again (macOS routes links and files through the cases
    // below instead): to come forward, the taskbar's New Window task, a link
    // or files.
    case "secondLaunch": {
      const { commandLine } = handOver;
      launch.receive({
        files: filesInArgv(commandLine, { defaultApp: process.defaultApp }),
        kind: "secondLaunch",
        newWindow: asksForNewWindow(commandLine),
        url: linkInArgv(commandLine),
      });
      return;
    }
    // A file handed over from the Finder: a double click where Instrument is
    // the default, Open With, or a drop on the Dock icon. The system hands
    // several files over one event each, so those arriving together open
    // together.
    case "file": {
      launch.receive({ kind: "files", paths: [handOver.path] });
      return;
    }
    // A link handed over from outside.
    case "link": {
      launch.receive({ kind: "link", url: handOver.url });
      return;
    }
    // The Dock icon, which brings a window back once every window is closed.
    case "activate": {
      launch.receive({ kind: "activate" });
      return;
    }
  }
});

/**
 * Settles once the launch has put up its windows, or whatever it shows in
 * their place. `boot.ts` waits for it, and answers for a launch that throws.
 */
export const opened = app.whenReady().then(bootstrapPrimaryInstance);

async function bootstrapPrimaryInstance() {
  logBootMark("main entry", mainEnteredAt);
  if (readyAt !== undefined) {
    logBootMark("app ready", readyAt);
  }
  logBootMark("bootstrapPrimaryInstance");
  // Until the keyring is open a key store answers empty, which must not be
  // remembered.
  rememberStoreReads(
    (file) => !file.endsWith(`.${KEY_FILE_EXTENSION}`) || canSaveKeys(),
  );
  keepTrapFatal();
  registerUnattendedQuit();
  holdNativeForDriving();

  // A workspace this build will not open is said in a window of its own, and
  // nothing else starts: no stores, no workspace, no other window.
  const refusal = getWorkspaceRefusal();
  if (refusal) {
    await showWorkspaceRefusal({ refusal });
    return;
  }

  // Before anything reads a sign-in, a key or a tab's storage. The key files
  // the host keeps are decrypted as it asks for them (`key-files.ts`).
  await timeBootStep("openKeyring", () =>
    openKeyring([
      path.join(workspaceKeysDir(), keyFileName(KEY_STORE_NAMES.session)),
      path.join(workspaceBrowserDir(), TAB_SESSION_STORAGE_FILE),
    ]),
  );

  const canContinueLaunch = await warnIfRunningX64BuildUnderARM64Translation();
  if (!canContinueLaunch) {
    app.quit();
    return;
  }

  // A development run is Electron's own binary, so the Dock would show
  // Electron's icon. It shows the app's in the development color instead, which
  // keeps it apart from an installed Instrument running beside it. An instance
  // studio-drive booted adds the dot of the color it was handed.
  if (import.meta.env.DEV && process.platform === "darwin") {
    void import("../../build/flavors/development/icon.png?asset").then(
      ({ default: icon }) => {
        const color = process.env.STUDIO_DRIVE_COLOR;
        if (!isDevInstanceColor(color)) {
          app.dock?.setIcon(icon);
          return;
        }
        // oxlint-disable-next-line studio/no-sync-content-read -- the app's own icon, in its bundle on local disk
        const image = nativeImage.createFromPath(icon);
        const { width, height } = image.getSize();
        const bitmap = image.toBitmap();
        drawCornerDot(bitmap, width, DEV_INSTANCE_COLORS[color]);
        app.dock?.setIcon(
          nativeImage.createFromBitmap(bitmap, { height, width }),
        );
      },
    );
  }

  if (asksToMoveToApplications()) {
    const choice = await waitForAnswer(() =>
      dialog.showMessageBoxSync({
        buttons: ["Move to Applications Folder", "Not Now"],
        cancelId: 1,
        defaultId: 0,
        message: `${APP_NAME} works best when run from the Applications folder. Would you like to move it now?`,
        title: "Move to Applications Folder?",
        type: "question",
      }),
    );

    if (choice === 0) {
      const moved = await waitForAnswer(() =>
        app.moveToApplicationsFolder({
          conflictHandler: () => {
            return (
              dialog.showMessageBoxSync({
                buttons: ["Replace", "Cancel"],
                cancelId: 1,
                defaultId: 0,
                message:
                  "An app with the same name already exists in the Applications folder. Do you want to replace it?",
                title: "Replace Existing App?",
                type: "question",
              }) === 0
            );
          },
        }),
      );

      if (moved) {
        app.quit();
        return;
      }
    }
  }

  await timeBootStep("waitForPreviousDevInstance", waitForPreviousDevInstance);

  // The app's windows run on the workspace's own session (getAppSession); the
  // default one still makes the main process's own requests.
  configureAppSession(session.defaultSession);

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  // The launch's first window is up already (`windows/early-window.ts`).
  const watchShortcuts = (window: BrowserWindow) => {
    optimizer.watchWindowShortcuts(window, { zoom: true });
  };
  BrowserWindow.getAllWindows().forEach(watchShortcuts);
  app.on("browser-window-created", (_, window) => {
    watchShortcuts(window);
  });

  createApplicationMenu();
  watchThemePreferenceAndApply(applyThemeToWindows);
  nativeTheme.on("updated", applyThemeToWindows);
  watchMacIconStyle();
  // Registered before any window exists, so no preload can ask before it answers.
  serveResolvedTheme();
  serveSetupState();
  serveKeptState();
  serveTabAsks();
  followTabsWithGuests();
  startPageClocks();
  servePageHost();
  placeAgentPopups();
  closePagesNoWindowShows();
  closeTabsOfDownloads();
  serveDrafts();
  serveBookmarks();
  serveLeaving();
  serveRendererExceptions();
  serveWindowActions();

  // Early, so the first requests to a local API server that is not running
  // already find it known as down. Back online, the queries that failed run
  // again.
  startNetworkStatus({
    onBackOnline: () =>
      void platformApiQueryClient.refetchQueries({ type: "active" }),
  });

  await timeBootStep("setupBinDirectory", setupBinDirectory);

  // A launch that is the app restarting itself to install an update brings
  // its window back as it was left, without taking focus, and says so when
  // the restart happened in view.
  const relaunchMarker = takeRelaunchMarker();
  const isPlaced = getWorkspaceRun().kind === "placed";
  const openedAtLogin = isPlaced && waitsFromLogin();
  // Asked of the desktop only where a window may stay hidden: on Linux one
  // with no tray would leave nothing to bring it back with.
  const hasIcon =
    isPlaced &&
    (openedAtLogin || relaunchMarker !== undefined) &&
    keepsRunning() &&
    (await trayHostPresent());
  const relaunchView = relaunchViewOf({
    keepsRunning: hasIcon,
    marker: relaunchMarker,
    now: Date.now(),
    platform: process.platform,
  });
  if (relaunchView) {
    logger.info(`Back from an automatic restart, window ${relaunchView}`);
  }
  // A launch the system made at login puts no window up: its windows wait
  // behind the Dock or the menu bar or tray icon for the person to ask, or
  // minimized where nothing else would bring them back.
  const viewAtLogin = openedAtLogin
    ? process.platform === "darwin" || hasIcon
      ? "hidden"
      : "minimized"
    : undefined;
  if (viewAtLogin) {
    logger.info(`Opened at login, window ${viewAtLogin}`);
  }
  launchView = relaunchView ?? viewAtLogin;
  comeBackAsLeft(launchView);
  void keepAutostartCurrent().catch(captureServerException);
  // Detect whether the app was updated since the last launch so Help can
  // say so.
  await timeBootStep("checkRecentVersionBump", () => {
    checkRecentVersionBump({
      restartedInView: relaunchView !== undefined && !!relaunchMarker?.inView,
    });
  });
  // What a quit or crash left mid-placing in the Finder, finished before
  // anything is placed again.
  void finishPlacingLeftovers().catch(captureServerException);
  // The browser daemons of an app that crashed or was killed, which its own
  // quit never closed.
  void closeAgentBrowserSessionsOfEndedApps().catch(captureServerException);

  // Claude Code reads only the proxy environment variables, so each process
  // of it is started with the proxy the system names for its API.
  setClaudeCodeSystemProxy(lastKnownSystemProxyFor);

  // A workspace with a folder starts now, and the launch's windows come up
  // while it does, below. A first launch's starts once setup's first step
  // places it (`workspaces.place`).
  const workspaceStarted =
    getWorkspaceRun().kind === "placed" ? startWorkspace() : undefined;
  // Its failure is the launch's, once the windows are up.
  workspaceStarted?.catch(() => undefined);
  if (workspaceStarted) {
    // Before any window's tab loads a page.
    await startBrowserSession();
  }

  // Development only: stage a made-up update and install it by restarting,
  // to exercise the automatic restart without a signed build.
  const simulateIdleRestart =
    !app.isPackaged &&
    process.env.IDLE_RESTART_SIMULATE === "1" &&
    canRelaunch();
  // Restarting by itself to install is for macOS and Windows.
  const installsUnattended =
    simulateIdleRestart || (app.isPackaged && canInstallUnattended());
  const updater = timeBootStepSync("createAppUpdater", () =>
    createStudioAppUpdater({
      // Approving the install approves the quit it ends in, so before-quit and
      // the window close go ahead without asking again. An install that then
      // fails takes the approval back, and brings back the windows it closed.
      confirmQuit: requestQuitApproval,
      installsUnattended,
      simulatedInstall: simulateIdleRestart
        ? () => {
            startAgainAfterQuit();
            app.quit();
          }
        : undefined,
      withdrawQuit: () => {
        withdrawQuitApproval();
        reopenAppWindows();
      },
    }),
  );
  setRestartUpdater(updater);
  // Setup's folder step has opened no workspace, so an update staged while it
  // is up installs at once: there is nothing to lose, and a long-stale
  // download would otherwise wait for the person to step away. Read on a
  // timer, since a staged update's status is held back from the window for a
  // day where it installs by itself. One try a launch, and as many across
  // launches as an automatic restart gets.
  const installAtFolderStep = setInterval(() => {
    if (isSetupSettled()) {
      clearInterval(installAtFolderStep);
    } else if (
      updater.readiness().type === "ready" &&
      readSetupState().step === "folder"
    ) {
      clearInterval(installAtFolderStep);
      void installStagedUpdateAtFolderStep();
    }
  }, 30_000);
  installAtFolderStep.unref();
  // A test copy checks only when asked, so a test never downloads an update.
  if (!testCopy()) {
    updater.pollForUpdates();
    powerMonitor.on("resume", updater.checkAfterWake);
  }
  if (installsUnattended) {
    startIdleRestart({
      installable: isStagedUpdateInstallable,
      // TEST SEAM: a development run or a preview build can shorten the
      // waits; a shipping build never reads the variable.
      timings: idleRestartTimings({
        fast:
          (!app.isPackaged || APP_FLAVOR.kind === "preview") &&
          process.env.IDLE_RESTART_FAST === "1",
      }),
      updater,
    });
  }

  registerFileDragHandler();

  const freezeWatchdog = startFreezeWatchdog();
  startSystemPresses();
  watchMainThreadStalls({
    onStall: noteLoadAfterStall,
    onTick: freezeWatchdog.beat,
    stackOf: freezeWatchdog.stackOf,
  });
  const delay = watchMainThreadDelay();
  followHost(
    (host, signal) =>
      host.internal.events.recordChanges(
        { everyMs: AGENT_WORK_NOTE_MS, kinds: ["messages"], live: true },
        { signal },
      ),
    {
      each: () => {
        delay.noteAgentWork();
      },
      what: "the transcripts' changes for the delay sampler",
    },
  );
  const noteInFront = (isFront: boolean) => {
    noteAppInFront(isFront);
    // A development build is driven off screen, where no window of it ever
    // has the keyboard.
    delay.setInFront(isFront || !app.isPackaged);
  };
  noteInFront(BrowserWindow.getFocusedWindow() !== null);
  app.on("browser-window-focus", () => {
    noteInFront(true);
    publisher.publish("window.state-changed", null);
  });
  app.on("browser-window-blur", () => {
    // After the focus moving to another of the app's windows lands.
    setTimeout(() => {
      noteInFront(BrowserWindow.getFocusedWindow() !== null);
      publisher.publish("window.state-changed", null);
    });
  });
  if (!app.isPackaged || APP_FLAVOR.kind === "preview") {
    freezeMainOnSignal();
  }
  watchProcessCpu(noteBusyPages);

  // The window opens at setup's size or its own, so it waits for setup's
  // slow facts (a few seconds at most, and never once setup is finished).
  await timeBootStep("setupStateKnown", setupStateKnown);
  // Their pages load while the workspace starts. Nothing of the workspace a
  // window reads in main is there before the start is done: its calls to
  // main's routes wait for their port to be served (`initializeRPC`), its
  // changes to the drafts and bookmarks wait for the start
  // (`whenStartSettled`), and its calls to the host wait for a run.
  await openWindowsWhileStarting({
    openWindows: () => {
      launch.openWindows();
      logBootMark("restoreAppWindows");
    },
    quits: {
      app,
      handled: whenWorkspaceQuitIsHandled(),
      isHandled: workspaceQuitIsHandled,
    },
    serveRoutes: () =>
      timeBootStep("initializeRPC", () => {
        initializeRPC({ appUpdater: updater });
      }),
    started: workspaceStarted?.then(() => {
      logBootMark("workspaceStarted");
    }),
  });

  timeBootStepSync("startAccounts", () => {
    // The host keeps the ChatGPT and Grok tokens fresh, on timers that stop
    // while the computer sleeps.
    const tellHostItWoke = async () => {
      try {
        await hostClient().internal.accounts.woke();
      } catch (error) {
        if (!isWorkspaceNotStarted(error)) {
          logger.warn("Couldn't tell the workspace the computer woke", error);
        }
      }
    };
    powerMonitor.on("resume", () => {
      void tellHostItWoke();
    });

    // The Claude account is whatever the CLI says: someone installs it or signs
    // in from a terminal, then comes back to the app.
    void refreshClaudeAccountStatus();
    startVideoProviderWatch();
    void keepClaudeCodeCurrent();
    app.on("browser-window-focus", () => {
      void refreshClaudeAccountStatus();
    });
  });

  // Let the initial window render before running the best-effort cache warmup.
  setTimeout(() => {
    void warmCommonFileOpenTargets();
  }, 1500);

  // Earlier builds kept V8's compiled code under userData; a few seconds
  // in, once the window is up, whatever they left goes.
  setTimeout(() => {
    void removeCompileCache(app.getPath("userData")).catch((error: unknown) => {
      console.error("Could not remove the compile cache", error);
    });
  }, 5000);

  // Nothing waits on this. It resolves once the GPU process has finished
  // reporting, which is the only point at which the answer is worth writing
  // down, and it is written for a support conversation rather than for the app.
  void logGpuStatus(app);

  // The first launch on a computer gives the Files sidebar the pins the
  // system's own file manager shows.
  void adoptSystemSidebarOnce();

  // The shared page this computer's download was started on, for someone new.
  startPageAfterSetup(({ body, id, token }) => {
    void gettingStartedInPlace().then(() =>
      openLink(`${APP_PROTOCOL}://page/${id}/${token}`, {
        fetchPage: () => Promise.resolve({ body }),
        // Not a link anyone just sent.
        gate: () => true,
      }),
    );
  });

  void startAuthCallbackServer();

  // A crash from the last session goes out now when the person chose to send
  // error reports without asking; otherwise it waits in Help.
  void endedSessionRecorded().then(sendPendingAutomatically);

  // Notices from us for this build and account, for Help.
  startNotices();
  startFeedbackQuestion();

  // The app directory as we serve it now, in place of the one built in.
  startAppCatalog();
  startModelSettings();
}

/** The Dock icon clicked once the windows are open. */
function activateApp() {
  // An agent's instance waiting off screen comes up when its Dock icon is
  // clicked.
  if (showHeldWindows()) {
    return;
  }
  // Windows Quit put away behind the menu bar icon come back as they were.
  if (comeBack()) {
    return;
  }
  // The Dock icon brings a window back once every window is closed. A
  // hidden window drawing a file's picture is not one to come back to.
  if (!getForegroundWindow()) {
    openAppWindow();
  }
}

/**
 * Bring the active foreground window forward, once the windows are open
 * (`Launch.comeForward` holds it until then).
 *
 * With no window to come forward this opens one. Relaunching the app is how a
 * user asks for a window back, and the single-instance lock routes that launch
 * here instead of starting a process that could serve it. On macOS the
 * window on the Space the person is looking at comes forward where the one
 * in front is on another (`windowOnSpace`).
 */
function focusForegroundWindow() {
  const target = windowOnSpace({ orNew: false }) ?? getForegroundWindow();
  if (target?.isVisible()) {
    if (target.isMinimized()) {
      target.restore();
    }
    target.focus();
    return;
  }
  ensureForegroundWindowVisible();
}

/**
 * A link from outside the app: the website's "Try in Instrument", a reply's
 * address pasted somewhere else, a note linking a file. The window comes
 * forward only for one that opens something or says why it cannot
 * (`outside-links.ts`), once however many files it names, and the one with
 * a tab already showing what it names brings that tab up. A bare
 * `instrument://` asks for the app alone and only brings it forward. A
 * hosted page arriving while someone new is in setup is held for its end
 * (`page-after-setup.ts`).
 */
function handleDeepLink(url: string) {
  const link = outsideLinkOf(url);
  // While the launch is booting, setup's record is not to be read yet, and
  // a computer with no workspace is one still in setup.
  const mayBeInSetup =
    launch.stage === "open"
      ? setupStillAsks()
      : getWorkspaceRun().kind === "unplaced";
  if (link?.kind !== "page" || !mayBeInSetup) {
    void openLink(url);
    return;
  }
  void (async () => {
    // Setup's state is known once the launch has put its windows up.
    await app.whenReady();
    await opened;
    if (await holdPageForSetup(link)) {
      launch.comeForward();
    } else {
      await openLink(url);
    }
  })().catch(captureServerException);
}

function openLink(
  url: string,
  {
    fetchPage,
    gate,
  }: Pick<Parameters<typeof openOutsideLink>[1], "gate"> & {
    fetchPage?: () => Promise<{ body: Uint8Array }>;
  } = {},
) {
  return openOutsideLink(url, {
    ask: openFromOutside,
    // The link that launched the app comes before the workspace has started.
    checks: {
      ...(fetchPage && { fetchPage }),
      // The button behind the link says it starts the guide, so a guide's
      // first step is written into a chat beside it.
      keepPage: async (...page) => {
        const file = await keepHostedPage(...page);
        startFirstStepOf(file);
        return file;
      },
      projects: async () => {
        await whenWorkspaceActorStarted();
        return hostClient().internal.chats.listProjects();
      },
    },
    comeForward: launch.comeForward,
    failed: captureServerException,
    ...(gate && { gate }),
    list: () =>
      addsOutsideLinks()
        ? (links, topic) => {
            addOutsideLinks(links, topic).catch(captureServerException);
          }
        : undefined,
    log: (line) => {
      // Scoped here, not at the top: a launch's own link comes through
      // before the module has finished evaluating.
      logger.scope("outside-link").info(line);
    },
    waiting: () => waitingAppWindowAsks().length,
  });
}

/**
 * Puts up what one hand-over from outside the app asks for, the road every
 * one takes: a link, files from the Finder or the Dock, and a launch's
 * arguments. Several files, folders and pages open as one new tab group, and
 * one thing alone comes up where a tab already shows it, or as a group of
 * its own (`showFromOutside`).
 */
function openFromOutside(asks: readonly AppWindowAsk[]) {
  showFromOutside(asks, launch.comeForward);
}

/** Files handed over together, put up after every hand-over that came before them. */
function openFilesFromOutside(hostPaths: readonly string[]) {
  if (hostPaths.length === 0) {
    return;
  }
  inArrivalOrder(
    Promise.resolve(asksOfAppFiles(hostPaths)),
    openFromOutside,
  ).catch((error: unknown) => {
    logger.scope("outside-files").error("Could not open files", error);
  });
}

/** A file from the Finder or the Dock, opened with the others arriving with it. */
function openFileTogether(hostPath: string) {
  filesTogether ??= createFilesTogether(openFilesFromOutside);
  filesTogether(hostPath);
}

/** The link a launch was handed, by the scheme this build answers to. */
function linkInArgv(argv: readonly string[]) {
  return argv.find((arg) => arg.startsWith(`${APP_PROTOCOL}://`));
}

function applyThemeToWindows() {
  updateAppWindowBackgroundColor();
}
