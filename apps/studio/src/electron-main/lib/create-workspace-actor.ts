import { writeTabGroupsFileNow } from "@/electron-main/windows/tab-groups-file";
import { getAppWindows } from "@/electron-main/windows/app-window";
import {
  leavePagesForQuit,
  pageDialogs,
} from "@/electron-main/browser-view/page-dialogs";
import {
  hasUnsavedDrafts,
  saveUnsavedDrafts,
} from "@/electron-main/drafts/serve-drafts";
import { keepNotificationsForQuit } from "@/electron-main/lib/kept-notifications";
import { writeDeviceStatusClosed } from "@/electron-main/lib/device-status";
import { sendRecordsAndStop } from "@/electron-main/lib/quit-records";
import {
  againOnceQuitWithdrawn,
  isQuitApproving,
  isQuitByPerson,
  isQuitGuardForcedInDev,
  requestQuit,
  startQuit,
  whenNoQuitUnderWay,
} from "@/electron-main/lib/quit";
import { ensureForegroundWindowVisible } from "@/electron-main/windows/ensure-foreground-visible";
import {
  finishBeforeLeaving,
  unsavedFilesIn,
} from "@/electron-main/windows/finish-before-leaving";
import { getForegroundWindow } from "@/electron-main/windows/foreground";
import { keepsOffScreen } from "@/electron-main/windows/on-screen";
import { comeBack } from "@/electron-main/tray/tray";
import { scheduledChatsQuitStops } from "@/electron-main/schedules/start-schedules";
import { chatsWaitingToRunCount } from "@/electron-main/lib/agent-facts";
import { is } from "@electron-toolkit/utils";
import { type DeviceId } from "@instrument-org/workspace/device";
import { shownName } from "@instrument-org/shared";
import { STOP_AGENTS_FOR_QUIT_MS } from "@instrument-org/workspace/programs";
import { upgradeWorkspace } from "@instrument-org/workspace/upgrade";
import { installFileChecks } from "@instrument-org/workspace/workspace-files";
import { installReporter } from "@instrument-org/workspace/workspace-host-main";
import { type StartValues } from "@instrument-org/workspace/workspace-host-protocol";
import { app, BrowserWindow, dialog, MessageChannelMain } from "electron";
import ms from "ms";
import { fromPromise } from "xstate";

import { getBrowserViewManager } from "../browser-view/manager";
import { CLOUD_FILE_CHECKS } from "./dataless";
import { isRefusedFile } from "./refused-files";
import { requestDownload } from "./mac-native";
import { fullMainState, pushMainStateChanges } from "./main-state-sources";
import { followPrivateChats } from "./private-chats-from-host";
import { writeSessionCookies } from "../browser-view/session-cookies";
import { recordInstalledUpdate } from "./actions";
import { timeBootStep } from "./boot-timing";
import { captureFor, captureServerException } from "./capture-server-exception";
import { isDictationInProgress } from "./dictation-in-progress";
import { flushLog, logger } from "./electron-logger";
import { getWorkspaceFolder, workspaceInAppData } from "./get-workspace-folder";
import {
  launchUpgrades,
  moveDraftsIn,
  noteLaunchStartedOver,
} from "./upgrade-workspace";
import { startGettingStarted } from "../getting-started/make-getting-started";
import { quitMachine } from "./quit-machine";
import { addQuitReason, confirmQuit } from "./quit-reasons";
import { windowForQuitQuestion } from "./quit-question";
import {
  markWorkspaceQuitHandled,
  workspaceQuitIsHandled,
} from "./workspace-quit-handled";
import {
  addWorkspaceQuitReasons,
  QUIT_FLUSH_MS,
  QUIT_QUESTION_MS,
  QUIT_TEARDOWN_MS,
  readWorkspaceWork,
  workspaceQuitStages,
} from "./quit-workspace";
import { runningDownloadNames } from "@/electron-main/browser-view/download-list";
import { armQuitWatchdog } from "./quit-watchdog";
import { setMainPlace } from "./main-place";
import { mainServices } from "./main-services";
import { appStartValues } from "./main-services/start-values";
import { startRecordsCopier } from "./records-copier";
import {
  computerSleeps,
  startWorkspaceHost,
  startWorkspaceHostAfresh,
  workspaceProcessStoppedAt,
} from "./workspace-host";
import { serveHostRuns } from "./workspace-host-process";
import {
  onHostEnd,
  onHostRun,
  onHostStoppedForGood,
} from "./workspace-host-runs";
import {
  expectWindowHostPorts,
  startWindowHostPorts,
} from "./window-host-ports";
import { stopDictationEngine } from "@/electron-main/dictation/dictation-here";
import { refreshSetupFacts } from "./setup-facts";
import { quitExitCode } from "./relaunch";
import { startBackgroundWork } from "./start-background-work";
import { postToHost } from "./tell-host";
import {
  againOnNextRun,
  expectHostRuns,
  hostClientNow,
  stopHost,
} from "./workspace-host-client";

/** What the watchdog gives `app.exit` past teardown's own deadline. */
const QUIT_WATCHDOG_SLACK_MS = ms("5 seconds");

/**
 * The longest `app.exit` waits for the log's last lines to reach the file,
 * well inside the watchdog's slack.
 */
const QUIT_LOG_FLUSH_MS = ms("500 ms");

/**
 * The workspace's host process, forked once for the app's run: a start
 * that failed and is asked for again reaches the same one, since a second
 * would be a second writer of this device's records, and starts it afresh
 * only once it has stopped for good (`startHostProcessAfresh`).
 */
let hostProcess: ReturnType<typeof startHostProcess> | undefined;

/** What the workspace's start set up in main, once for the app's run. */
let opened:
  | {
      recordsCopier: ReturnType<typeof startRecordsCopier>;
      started: Promise<boolean>;
    }
  | undefined;

/**
 * Starts the workspace in its host process: starts the host, moves in the
 * drafts another build left at the top level, then starts main's records
 * copier and lets the host's first run start, in which the launch's upgrades
 * are made in the background. Answers once the copier is up, with `started`,
 * which settles with whether a run of the host started, without waiting for
 * it: main serves the windows its routes meanwhile, and its calls to the
 * host wait for the run (`expectHostRuns`). Asked again after a start that
 * failed, it does again only what that start left undone, with a host
 * started afresh where the last one stopped for good.
 */
export async function createWorkspaceActor(deviceId: DeviceId) {
  const rootDir = getWorkspaceFolder();

  const inAppData = workspaceInAppData();
  const startValues = () => appStartValues({ deviceId, inAppData, rootDir });
  const startedAfresh =
    hostProcess !== undefined && workspaceProcessStoppedAt() !== undefined;
  hostProcess ??= startHostProcess({ startValues });
  if (startedAfresh) {
    startHostProcessAfresh(hostProcess);
  }
  const { runs, supervisor: workspaceHost } = hostProcess;
  // As soon as there is a host to stop, so a quit asked from here on goes
  // through it.
  if (!workspaceQuitIsHandled()) {
    handleWorkspaceQuit(workspaceHost);
  }
  if (opened && !startedAfresh) {
    return opened;
  }
  // Nothing of the start from here on is set going under a quit's teardown.
  // One taken back (an update that could not be installed) lets the start go
  // on.
  await whenNoQuitUnderWay();
  if (opened) {
    // Main's side is up already, so the fresh host's first run starts at once.
    const started = timeBootStep("startHostRuns", () => runs.startRuns());
    startBackgroundWork(started);
    opened = { ...opened, started };
    return opened;
  }

  noteLaunchStartedOver();
  moveDraftsIn(rootDir);

  // Before anything opens a chat or a synced store: the workspace's records
  // are read and written in the local copy, which the copier keeps in step
  // with the workspace folder.
  const recordsCopier = startRecordsCopier({ deviceId, rootDir });
  setMainPlace({ copier: recordsCopier, device: deviceId, rootDir });
  // What setup reads of the chats waits on the copier's first look, before
  // which a first launch's local copy has none of them.
  void recordsCopier.lookedOnce().then(refreshSetupFacts);

  // Its first run starts once main's records copier and place are set,
  // which the workspace reaches through main.
  const started = timeBootStep("startHostRuns", () => runs.startRuns());
  // In the background: they wait for the copier's first look, and a quit
  // asks about one with work while it runs. Each step is idempotent, so a
  // run that ends under one has them made again on the next, and a quit
  // taken back has them made again now.
  void againOnceQuitWithdrawn((quitUnderWay) =>
    againOnNextRun(() =>
      upgradeWorkspace({
        ...launchUpgrades(deviceId, rootDir, recordsCopier),
        quitUnderWay,
      }),
    ),
  ).catch(captureServerException);
  startGettingStarted({ device: deviceId, records: recordsCopier });
  recordInstalledUpdate();
  // What another device writes is looked for by the workspace whenever a
  // window comes forward and every minute while one is in front.
  postToHost({
    front: BrowserWindow.getFocusedWindow() !== null,
    type: "setWorkspaceInFront",
  });
  app.on("browser-window-focus", () => {
    postToHost({ front: true, type: "setWorkspaceInFront" });
    recordsCopier.look();
    // The person may have come back from System Settings.
    postToHost({ type: "lookAgainAtBundledMacApps" });
  });
  app.on("browser-window-blur", () => {
    // After the focus moving to another of the app's windows lands.
    setTimeout(() => {
      if (BrowserWindow.getFocusedWindow() === null) {
        postToHost({ front: false, type: "setWorkspaceInFront" });
      }
    });
  });
  startBackgroundWork(started);

  opened = { recordsCopier, started };
  return opened;
}

/**
 * Sets up the workspace's own quit, once for the app's run, as the start
 * forks its host: the quit's questions,
 * the one over main's list of reasons (`confirmQuit`) among them, with
 * this module's readers of what the workspace, the downloads and the
 * schedules would lose added to it, then Keep running and the teardown,
 * which stops `workspaceHost`.
 */
function handleWorkspaceQuit(
  workspaceHost: ReturnType<typeof startHostProcess>["supervisor"],
): void {
  const browserViewManager = getBrowserViewManager();

  const appWindowContents = () =>
    getAppWindows().map((window) => window.webContents);

  // The window a quit's question hangs from, so it is a sheet on the window
  // it asks about rather than a detached app-modal box that can end up
  // behind it: the one in front where it is on screen. With none on screen
  // (the app running behind its menu bar icon with its windows put away, or
  // in the Dock with every window closed), a sheet on a hidden window would
  // never be seen, so on macOS the windows Quit put away come back, or the
  // one in front, or a new one (`windowForQuitQuestion`). An instance an
  // agent drives holds every question for its script, so nothing comes up.
  const windowForQuestion = () =>
    windowForQuitQuestion({
      bringUpWindow: () => {
        if (keepsOffScreen()) {
          return null;
        }
        if (!comeBack()) {
          ensureForegroundWindowVisible();
        }
        return getForegroundWindow();
      },
      platform: process.platform,
      visibleWindow: () => {
        const window = getForegroundWindow();
        return window?.isVisible() ? window : null;
      },
    });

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
    const parentWindow = await windowForQuestion();
    const { response } = await (parentWindow
      ? dialog.showMessageBox(parentWindow, options)
      : dialog.showMessageBox(options));
    return response === 1;
  };

  // What quitting now would cost, read at each quit: the chats at work and
  // the jobs chats left running, from the workspace running now, the
  // downloads still running, the scheduled chats about to run, the open files
  // whose changes a last try could not save, and, for a quit a person started,
  // the ones that stop running here. A question the workspace does not answer
  // in time adds nothing. A chat waiting on the person is not counted: its
  // question is still there at the next launch.
  addWorkspaceQuitReasons(hostClientNow);
  addQuitReason(() => [{ kind: "downloads", names: runningDownloadNames() }]);
  addQuitReason(() => [{ count: chatsWaitingToRunCount(), kind: "waiting" }]);
  addQuitReason(async () => {
    const { areSavesUnderWay, paths } = await unsavedFilesIn(
      appWindowContents(),
      { saves: true },
    );
    return [
      { areSavesUnderWay, kind: "unsavedFiles", names: paths.map(shownName) },
    ];
  });
  addQuitReason(async ({ byPerson }) =>
    byPerson
      ? [
          {
            count: await scheduledChatsQuitStops(
              AbortSignal.timeout(QUIT_QUESTION_MS),
            ),
            kind: "scheduled",
          },
        ]
      : [],
  );

  // The one quit question, over every reason on the list, the launch's
  // upgrades of the workspace folder among them while they run.
  const confirmQuitWithRunningWork = () =>
    confirmQuit({
      ask: { byPerson: isQuitByPerson() },
      capture: captureServerException,
      showQuestion: async (options) => {
        const parentWindow = await windowForQuestion();
        const { response } = await (parentWindow
          ? dialog.showMessageBox(parentWindow, options)
          : dialog.showMessageBox(options));
        return response;
      },
    });

  const quitStages = workspaceQuitStages({
    capture: captureServerException,
    host: hostClientNow,
    // The workspace's records are on this computer already, and the next
    // launch's copier sends what this one had not, so the copier gets a
    // moment to send what was just written, this device's last tab groups
    // and closed status among it, and is then ended: a write the sync
    // service holds up never holds up the quit. Before the start has made
    // a copier there is nothing for it to send.
    sendRecords: async () => {
      if (opened) {
        await sendRecordsAndStop(
          opened.recordsCopier,
          [writeTabGroupsFileNow, writeDeviceStatusClosed],
          QUIT_FLUSH_MS,
        );
      }
    },
    // Asked to shut down, given a moment, then killed.
    stopHostProcess: () => workspaceHost.stop(),
    warn: (message, error) => {
      logger.warn(message, error);
    },
  });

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
          stopHost();
          // Where teardown ran out before the host shut down. Were this
          // thread stuck, the quit watchdog ends main and the host's own
          // watch on main ends it.
          workspaceHost.kill();
          // app.exit skips everything after it, so what is still waiting goes
          // to disk here: the tab groups and status too, where the teardown
          // ran out before the copier's last send.
          saveUnsavedDrafts();
          writeTabGroupsFileNow();
          writeDeviceStatusClosed();
          // The log's last lines, this stage's among them, go out on main's
          // event loop, which `app.exit` ends: they get a moment to land.
          void flushLog(QUIT_LOG_FLUSH_MS).finally(() => {
            app.exit(quitExitCode());
          });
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
        saveDrafts: saveUnsavedDrafts,
        stopHostRestarts: () => {
          workspaceHost.quitting();
        },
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
        closeBrowserSessions: fromPromise(quitStages.closeBrowserSessions),
        closePages: fromPromise(() => browserViewManager.closePagesForQuit()),
        finishWindows: fromPromise(() => {
          browserViewManager.saveHistoriesForQuit();
          void keepNotificationsForQuit();
          return finishBeforeLeaving(appWindowContents());
        }),
        stopAgents: fromPromise(quitStages.stopAgents),
        // The cookies are encrypted, which takes a turn the exit doesn't
        // have. The pages are closed by now, so no site changes one after.
        stopServices: fromPromise(async () => {
          await Promise.all([
            writeSessionCookies(),
            quitStages.stopServices(),
            stopDictationEngine(),
          ]);
        }),
      },
      delays: {
        agentsStop: STOP_AGENTS_FOR_QUIT_MS,
        teardown: QUIT_TEARDOWN_MS,
      },
    }),
    {
      // Throws when the agents cannot be counted, or the workspace does not
      // answer in time, or a window does not say which files are not saved,
      // which a quit nobody asked for reads as busy.
      runningWork: async () => {
        const [work, files] = await Promise.all([
          readWorkspaceWork(hostClientNow),
          unsavedFilesIn(appWindowContents(), { saves: false }),
        ]);
        if (!files.isComplete) {
          throw new Error("A window did not say which files are not saved");
        }
        return {
          ...work,
          dictating: isDictationInProgress(),
          unsavedDrafts: hasUnsavedDrafts(),
          unsavedFiles: files.paths.length > 0,
        };
      },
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
  markWorkspaceQuitHandled();
}

/**
 * Forks the workspace's host process and serves each of its runs
 * (`serveHostRuns`): main's services, made for each run's link, which let
 * go of what the run left on the browser's pages once the link closes, with
 * the workspace's `startValues`; and main's state. Main follows the host's
 * private chats through each run, and the windows' ports to it.
 */
function startHostProcess({ startValues }: { startValues: () => StartValues }) {
  // Where the errors of the workspace package's code that main runs go.
  installReporter(captureFor("workspace"));
  // For what main reads itself of the person's files, its drafts.
  installFileChecks({
    ...CLOUD_FILE_CHECKS,
    isRefusedFile,
    requestDownload,
  });
  expectHostRuns();
  followPrivateChats();
  let supervisor: ReturnType<typeof startWorkspaceHost> | undefined;
  const runs = serveHostRuns({
    capture: captureServerException,
    giveUp: (reason, why) => {
      supervisor?.giveUp(reason, why);
    },
    makeChannel: () => new MessageChannelMain(),
    services: (closed) => mainServices({ closed, startValues }),
    sleeps: computerSleeps,
    state: {
      changes: pushMainStateChanges,
      full: fullMainState,
    },
  });
  // Before the host starts, since a fork that fails to launch is told at
  // once.
  onHostRun((run) => {
    void runs.linked(run);
  });
  onHostEnd(({ run }) => {
    runs.ended(run);
  });
  onHostStoppedForGood(() => {
    runs.stoppedForGood();
  });
  // Before the host starts too: a fork that fails to launch stops the host for
  // good at once, and a window never told so waits for a port forever.
  startWindowHostPorts();
  supervisor = startWorkspaceHost();
  return { runs, supervisor };
}

/**
 * Starts the host process afresh once it stopped for good, for a start of
 * the workspace asked for again: main's calls to it, its runs' service and
 * the windows' ports wait for the next run.
 * The process that stopped has ended, so the new one is the only writer.
 */
function startHostProcessAfresh(
  host: ReturnType<typeof startHostProcess>,
): void {
  expectHostRuns();
  host.runs.expectRuns();
  expectWindowHostPorts();
  startWorkspaceHostAfresh();
}
