import { writeTabGroupsFileNow } from "@/electron-main/windows/tab-groups-file";
import { getAppWindows } from "@/electron-main/windows/app-window";
import {
  leavePagesForQuit,
  pageDialogs,
} from "@/electron-main/browser-view/page-dialogs";
import { saveUnsavedDrafts } from "@/electron-main/drafts/serve-drafts";
import { startAppSignInChecks } from "@/electron-main/lib/app-sign-in-check";
import { writeDeviceStatusClosed } from "@/electron-main/lib/device-status";
import { sendRecordsAndStop } from "@/electron-main/lib/quit-records";
import {
  isQuitApproving,
  isQuitByPerson,
  isQuitGuardForcedInDev,
  isQuitUnderWay,
  requestQuit,
  startQuit,
} from "@/electron-main/lib/quit";
import { ensureForegroundWindowVisible } from "@/electron-main/windows/ensure-foreground-visible";
import { finishBeforeLeaving } from "@/electron-main/windows/finish-before-leaving";
import { getForegroundWindow } from "@/electron-main/windows/foreground";
import { keepsOffScreen } from "@/electron-main/windows/on-screen";
import { comeBack } from "@/electron-main/tray/tray";
import { scheduledChatsQuitStops } from "@/electron-main/schedules/start-schedules";
import { is } from "@electron-toolkit/utils";
import {
  type DeviceId,
  fromWireError,
  STOP_AGENTS_FOR_QUIT_MS,
  type WorkspaceInput,
} from "@instrument-org/workspace/electron";
import { type MainServices } from "@instrument-org/workspace/workspace-host-protocol";
import { app, BrowserWindow, dialog, MessageChannelMain } from "electron";
import ms from "ms";
import { fromPromise } from "xstate";

import { getBrowserViewManager } from "../browser-view/manager";
import { hostedLeases, hostedLimiter } from "./hosted-limiter";
import {
  checkMainStateAfterAnswer,
  fullMainState,
  pushMainStateChanges,
} from "./main-state-sources";
import { followPrivateChats } from "./private-chats-from-host";
import { flushKeptState } from "../stores/workspace/kept-state";
import { writeSessionCookies } from "../browser-view/session-cookies";
import { recordInstalledUpdate } from "./actions";
import { rememberAppsReady } from "./apps";
import { timeBootStep } from "./boot-timing";
import { captureServerException } from "./capture-server-exception";
import { followHost } from "./follow-host";
import { isDictationInProgress } from "./dictation-in-progress";
import { flushLog, logger } from "./electron-logger";
import { installPythonBaseInEachRun } from "./install-python-base";
import { getWorkspaceFolder, workspaceInAppData } from "./get-workspace-folder";
import {
  leaveUpgradesToNextLaunch,
  upgradeWorkspace,
  upgradeWorkspaceStores,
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
import { startRecordsCopier } from "./records-copier";
import {
  computerSleeps,
  startWorkspaceHost,
  startWorkspaceHostAfresh,
  workspaceProcessStoppedAt,
} from "./workspace-host";
import {
  prepareMainForHostProcess,
  serveHostRuns,
} from "./workspace-host-process";
import {
  onHostEnd,
  onHostRun,
  onHostStoppedForGood,
} from "./workspace-host-runs";
import { startWindowHostPorts } from "./window-host-ports";
import { noteRecordsLookedOnce } from "./setup-facts";
import { quitExitCode } from "./relaunch";
import { removeFormerRuntime } from "./runtime-dir";
import {
  againOnNextRun,
  runEndedUnder,
  expectHostRuns,
  hostClient,
  hostClientNow,
  postToHost,
  stopHost,
} from "./workspace-host-client";
import { appCredentialsInput } from "./workspace-input/app-credentials";
import { browserInput } from "./workspace-input/browser";
import { draftsInput } from "./workspace-input/drafts";
import { filesInput } from "./workspace-input/files";
import { modelsInput } from "./workspace-input/models";
import { personDataInput } from "./workspace-input/person-data";
import { preferencesInput } from "./workspace-input/preferences";
import { printingInput } from "./workspace-input/printing";
import { startValuesInput } from "./workspace-input/start-values";
import { tabHostInput } from "./workspace-input/tab-host";
import { telemetryInput } from "./workspace-input/telemetry";
import { trashInput } from "./workspace-input/trash";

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

/** Whether a run of the host has started the workspace's background work (`startBackgroundWork`). */
let backgroundStarted = false;

/**
 * Whether the launch's upgrades were made in the host process running now,
 * whose runs may then start (`startRuns`): not yet for a host started
 * afresh.
 */
let upgraded = false;

/** What the workspace's start set up in main once the upgrades were done, once for the app's run. */
let opened:
  | {
      recordsCopier: ReturnType<typeof startRecordsCopier>;
      started: Promise<boolean>;
    }
  | undefined;

/**
 * Starts the workspace in its host process: forks the host, runs the
 * launch's upgrades in it, then starts main's records copier and lets the
 * host's first run start. Answers once the copier is up, with `started`,
 * which settles with whether a run of the host started, without waiting
 * for it: main serves the windows its routes once the upgrades are done,
 * and its calls to the host wait for the run (`expectHostRuns`). Asked
 * again after a start that failed, it does again only what that start
 * left undone: the upgrades where they failed, and a host started afresh,
 * its upgrades made again, where the last one stopped for good.
 */
export async function createWorkspaceActor(deviceId: DeviceId) {
  const rootDir = getWorkspaceFolder();

  // The layout upgrade runs only on a workspace in the app's own data
  // (`upgradeWorkspace`), which is also the only one that ever held 1.x
  // tasks.
  const inAppData = workspaceInAppData();
  const services = mainServices({
    startValues: () => startValuesInput({ deviceId, inAppData, rootDir }),
  });
  const buildInput = () => ({
    ...startValuesInput({ deviceId, inAppData, rootDir }),
    ...browserInput(getBrowserViewManager()),
    ...tabHostInput(),
    ...appCredentialsInput(),
    ...modelsInput(),
    ...preferencesInput(),
    ...filesInput(),
    ...trashInput(),
    ...personDataInput(),
    ...draftsInput(),
    ...printingInput(),
    ...telemetryInput(),
  });
  // The workspace's own process, forked before the launch's upgrades, whose
  // boot migrations run in it.
  const startedAfresh =
    hostProcess !== undefined && workspaceProcessStoppedAt() !== undefined;
  hostProcess ??= startHostProcess({ buildInput, services });
  if (startedAfresh) {
    startHostProcessAfresh(hostProcess);
    upgraded = false;
  }
  const { runs, supervisor: workspaceHost } = hostProcess;
  // Before the upgrades, which a quit may stop, asking about one with work: a
  // step that never answers holds nothing but the quit's own question.
  if (!workspaceQuitIsHandled()) {
    handleWorkspaceQuit(workspaceHost);
  }
  if (opened && upgraded) {
    return opened;
  }
  try {
    // Each step is idempotent, so a run that ends under one costs only the
    // upgrades made again on the next run, and a quit during them only the
    // upgrades made again on the next launch.
    await timeBootStep("upgradeWorkspace", () =>
      againOnNextRun(() => upgradeWorkspace({ deviceId, inAppData, rootDir })),
    );
  } catch (error) {
    // The host process stopped for good before the upgrades were done: the
    // app opens without the workspace, and Help says Instrument needs to
    // restart. A second run ending under them leaves them to the next
    // launch, as a quit does, with the chats still on their databases kept
    // out of the list, rather than keeping the workspace from opening.
    const secondRunEnded = runEndedUnder(error);
    if (
      !isQuitUnderWay() &&
      workspaceProcessStoppedAt() === undefined &&
      !secondRunEnded
    ) {
      throw error;
    }
    if (secondRunEnded && !isQuitUnderWay()) {
      captureServerException(error);
      await leaveUpgradesToNextLaunch({ deviceId, rootDir });
    }
    logger.warn(
      "The launch's upgrades stopped with the workspace process",
      error,
    );
  }
  // A quit approved during the upgrades ends the app: nothing of the start
  // after them is set going under its teardown.
  if (isQuitUnderWay()) {
    return new Promise<never>(() => undefined);
  }
  upgraded = true;
  if (opened) {
    // Main's side is up already, so the fresh host's first run starts at once.
    const started = timeBootStep("startHostRuns", () => runs.startRuns());
    startBackgroundWork(started);
    opened = { ...opened, started };
    return opened;
  }

  // Before anything opens a chat or a synced store: the workspace's records
  // are read and written in the local copy, which the copier keeps in step
  // with the workspace folder.
  const recordsCopier = startRecordsCopier({ deviceId, rootDir });
  setMainPlace({ copier: recordsCopier, device: deviceId, rootDir });
  // What setup reads of the chats waits on the copier's first look, before
  // which a first launch's local copy has none of them.
  void recordsCopier.lookedOnce().then(noteRecordsLookedOnce);

  // Its first run starts once main's records copier and place are set,
  // which the workspace reaches through main.
  const started = timeBootStep("startHostRuns", () => runs.startRuns());
  // In the background, once the copier has looked: the upgrades that write
  // the synced stores, against the local copy, which a quit asks about while
  // one with work runs, made again on the next run where one ends under
  // them.
  void recordsCopier
    .lookedOnce()
    .then(() =>
      againOnNextRun(() =>
        upgradeWorkspaceStores({
          deviceId,
          records: recordsCopier,
          rootDir,
        }),
      ),
    )
    .catch(captureServerException);
  startGettingStarted({ device: deviceId, records: recordsCopier });
  rememberAppsReady();
  recordInstalledUpdate();
  startAppSignInChecks();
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
 * forks its host and before the launch's upgrades: the quit's questions,
 * the one over main's list of reasons (`confirmQuit`) among them, with
 * this module's readers of what the workspace, the downloads and the
 * schedules would lose added to it, then Keep running and the teardown,
 * which stops `workspaceHost`.
 */
function handleWorkspaceQuit(
  workspaceHost: ReturnType<typeof startHostProcess>["supervisor"],
): void {
  const browserViewManager = getBrowserViewManager();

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
  // downloads still running, and, for a quit a person started, the scheduled
  // chats that stop running here. A question the workspace does not answer
  // in time adds nothing. A chat waiting on the person is not counted: its
  // question is still there at the next launch.
  addWorkspaceQuitReasons(hostClientNow);
  addQuitReason(() => [{ kind: "downloads", names: runningDownloadNames() }]);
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
    // service holds up never holds up the quit. Before the upgrades are
    // done there is no copier yet, and nothing for it to send.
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
          // app.exit skips everything after it, so what the windows wrote in
          // the last moments goes to disk here: the tab groups and status
          // too, where the teardown ran out before the copier's last send.
          flushKeptState();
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
          return finishBeforeLeaving(
            getAppWindows().map((window) => window.webContents),
          );
        }),
        stopAgents: fromPromise(quitStages.stopAgents),
        // The cookies are encrypted, which takes a turn the exit doesn't
        // have. The pages are closed by now, so no site changes one after.
        stopServices: fromPromise(async () => {
          await Promise.all([writeSessionCookies(), quitStages.stopServices()]);
        }),
      },
      delays: {
        agentsStop: STOP_AGENTS_FOR_QUIT_MS,
        teardown: QUIT_TEARDOWN_MS,
      },
    }),
    {
      // Throws when the agents cannot be counted, or the workspace does not
      // answer in time, which a quit nobody asked for reads as busy.
      runningWork: async () => ({
        ...(await readWorkspaceWork(hostClientNow)),
        dictating: isDictationInProgress(),
        downloads: runningDownloadNames().length,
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
  markWorkspaceQuitHandled();
}

/**
 * Has main reach the workspace in its host process
 * (`prepareMainForHostProcess`), then forks it and serves each of its runs
 * (`serveHostRuns`): the config `buildInput` makes, with the browser and
 * the hosted services' slots as one run's link reaches them, which let go
 * of what it left once the link closes; main's `services`; and main's
 * state. Main follows the host's private chats through each run, and the
 * windows' ports to it.
 */
function startHostProcess({
  buildInput,
  services,
}: {
  buildInput: () => Omit<WorkspaceInput, "webSearch">;
  services: MainServices;
}) {
  prepareMainForHostProcess(buildInput());
  expectHostRuns();
  followPrivateChats();
  let supervisor: ReturnType<typeof startWorkspaceHost> | undefined;
  const runs = serveHostRuns({
    capture: captureServerException,
    config: (closed) => ({
      ...buildInput(),
      browser: getBrowserViewManager().browserOverLink(closed),
      hostedLimiter: hostedLeases(hostedLimiter, { closed }),
    }),
    giveUp: (reason, why) => {
      supervisor?.giveUp(reason, why);
    },
    makeChannel: () => new MessageChannelMain(),
    services,
    sleeps: computerSleeps,
    state: {
      changes: pushMainStateChanges,
      checkAfterAnswer: checkMainStateAfterAnswer,
      full: fullMainState,
    },
  });
  // Before the fork, whose failure to launch is told at once.
  onHostRun((run) => {
    void runs.linked(run);
  });
  onHostEnd(({ run }) => {
    runs.ended(run);
  });
  onHostStoppedForGood(() => {
    runs.stoppedForGood();
  });
  // Before the fork too: a fork that fails to launch stops the host for
  // good at once, and a window never told so waits for a port forever.
  startWindowHostPorts();
  supervisor = startWorkspaceHost();
  return { runs, supervisor };
}

/**
 * What the workspace does in the background once it has started, set going
 * by the first run of its host process that does (`started`). Each run of
 * its host process after the first starts again what that run holds in its
 * memory alone (the look at another device's records) or may have left
 * half done (the Python packages); what the first run wrote stays.
 */
function startBackgroundWork(started: Promise<boolean>): void {
  void started.then((didStart) => {
    if (!didStart) {
      logger.warn("The workspace process stopped before the workspace started");
      return;
    }
    if (backgroundStarted) {
      return;
    }
    backgroundStarted = true;
    const start = hostClient().internal.control.start;
    followHost(
      (host, signal) =>
        host.internal.control.start.startRecordArrivals(undefined, { signal }),
      {
        each: (error) => {
          logger.warn(
            "Could not look at another device's chat records",
            fromWireError(error),
          );
        },
        what: "the look at another device's chat records",
      },
    );
    // In the background: a shell builds its mounts per command, so the bundled
    // skills appear in the shell for the first command after this lands. What
    // the runtime folder replaced goes once its skills are in place, the `bin`
    // links having been made before the workspace started.
    start
      .prepareBundledSkills()
      .catch((error: unknown) => {
        logger.warn("Could not prepare the bundled skills", error);
      })
      .then(() => removeFormerRuntime())
      .catch((error: unknown) => {
        logger.warn("Could not remove the former runtime folders", error);
      });
    installPythonBaseInEachRun();
    // The `soffice` a script finds on its PATH, where LibreOffice is
    // installed, since a launch may have made the `bin/` links anew.
    start.linkOfficeIfInstalled().catch((error: unknown) => {
      logger.warn("Could not link soffice", error);
    });
  });
}

/**
 * Starts the host process afresh once it stopped for good, for a start of
 * the workspace asked for again: main's calls to it and its runs' service
 * wait for the next run, which starts once the upgrades are made in it.
 * The process that stopped has ended, so the new one is the only writer.
 */
function startHostProcessAfresh(
  host: ReturnType<typeof startHostProcess>,
): void {
  expectHostRuns();
  host.runs.expectRuns();
  startWorkspaceHostAfresh();
}
