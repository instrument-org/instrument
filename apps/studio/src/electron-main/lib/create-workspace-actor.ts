import { findInstalledMacApps } from "@/electron-main/lib/file-open-target";
import { writeTabGroupsFileNow } from "@/electron-main/windows/tab-groups-file";
import { getAppWindows } from "@/electron-main/windows/app-window";
import {
  leavePagesForQuit,
  pageDialogs,
} from "@/electron-main/browser-view/page-dialogs";
import { startAppSignInChecks } from "@/electron-main/lib/app-sign-in-check";
import { writeDeviceStatusClosed } from "@/electron-main/lib/device-status";
import { sendRecordsAndStop } from "@/electron-main/lib/quit-records";
import {
  isQuitApproving,
  isQuitByPerson,
  isQuitGuardForcedInDev,
  requestQuit,
  startQuit,
} from "@/electron-main/lib/quit";
import { ensureForegroundWindowVisible } from "@/electron-main/windows/ensure-foreground-visible";
import {
  FINISH_BEFORE_LEAVING_MS,
  finishBeforeLeaving,
} from "@/electron-main/windows/finish-before-leaving";
import { getForegroundWindow } from "@/electron-main/windows/foreground";
import { scheduledChatsQuitStops } from "@/electron-main/schedules/start-schedules";
import { is } from "@electron-toolkit/utils";
import {
  BACKGROUND_PROCESS_TEARDOWN_MS,
  type DeviceId,
  fromWireError,
  localRecordsLayout,
  mainClientInProcess,
  type MainServices,
  setMainClient,
  STOP_AGENTS_FOR_QUIT_MS,
  type WorkspaceInput,
} from "@instrument-org/workspace/electron";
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
import { writeSessionCookiesNow } from "../browser-view/session-cookies";
import { recordInstalledUpdate } from "./actions";
import { rememberAppsReady } from "./apps";
import { timeBootStep } from "./boot-timing";
import { startBashWorker } from "./bash-worker";
import { captureServerException } from "./capture-server-exception";
import { followHost } from "./follow-host";
import { isDictationInProgress } from "./dictation-in-progress";
import { logger } from "./electron-logger";
import {
  getWorkspaceFolder,
  workspaceInAppData,
  workspaceMachineDir,
} from "./get-workspace-folder";
import { upgradeWorkspace, upgradeWorkspaceStores } from "./upgrade-workspace";
import { startGettingStarted } from "../getting-started/make-getting-started";
import {
  BROWSER_SESSIONS_CLOSE_MS,
  PAGES_CLOSE_MS,
  quitMachine,
} from "./quit-machine";
import { quitPrompt, runningJobNames } from "./quit-prompt";
import { runningDownloadNames } from "@/electron-main/browser-view/download-list";
import { armQuitWatchdog } from "./quit-watchdog";
import { setMainPlace } from "./main-place";
import { mainServices } from "./main-services";
import { startRecordsCopier } from "./records-copier";
import {
  startWorkspaceHost,
  workspaceProcessStoppedAt,
} from "./workspace-host";
import {
  prepareMainForHostProcess,
  serveHostRuns,
} from "./workspace-host-process";
import {
  onHostEnd,
  onHostRun,
  onHostStarted,
  onHostStoppedForGood,
} from "./workspace-host-runs";
import { HOST_SHUTDOWN_WAIT_MS } from "./workspace-host-supervisor";
import { startWindowHostPorts } from "./window-host-ports";
import { workspaceProcessThisLaunch } from "./workspace-process-launch";
import { noteRecordsLookedOnce } from "./setup-facts";
import { quitExitCode } from "./relaunch";
import { removeFormerRuntime } from "./runtime-dir";
import {
  hostClient,
  postToHost,
  startHost,
  startHostShell,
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
  // The workspace's own process, only behind its Developer flag, so a run
  // without it pays no memory for one. Forked before the launch's upgrades,
  // whose boot migrations run in it.
  const hostProcess = workspaceProcessThisLaunch()
    ? startHostProcess({ buildInput, services })
    : undefined;
  const workspaceHost = hostProcess?.supervisor;
  if (!hostProcess) {
    // Before anything in the workspace reaches main's services, which it
    // does through the same client wherever it runs.
    setMainClient(mainClientInProcess(services, captureServerException));
  }
  try {
    await timeBootStep("upgradeWorkspace", () =>
      upgradeWorkspace({ deviceId, inAppData, rootDir }),
    );
  } catch (error) {
    // The host process stopped for good before the upgrades were done: the
    // app opens without the workspace, and Help says chats stopped working.
    if (workspaceProcessStoppedAt() === undefined) {
      throw error;
    }
    logger.warn(
      "The launch's upgrades stopped with the workspace process",
      error,
    );
  }

  if (!hostProcess) {
    // Every agent shell runs in one process of its own, so neither a long
    // walk nor running out of memory there reaches the window, unless
    // INSTRUMENT_BASH_WORKER=0. The host process starts its own.
    startHostShell(startBashWorker);
  }

  // Before anything opens a chat or a synced store: the workspace's records
  // are read and written in the local copy, which the copier keeps in step
  // with the workspace folder.
  const recordsCopier = startRecordsCopier({ deviceId, rootDir });
  setMainPlace({ copier: recordsCopier, device: deviceId, rootDir });
  // What setup reads of the chats waits on the copier's first look, before
  // which a first launch's local copy has none of them.
  void recordsCopier.lookedOnce().then(noteRecordsLookedOnce);

  let started = true;
  if (hostProcess) {
    // Its first run starts once main's records copier and place are set,
    // which the workspace reaches through main.
    started = await timeBootStep("startHostRuns", () =>
      hostProcess.runs.startRuns(),
    );
    if (!started) {
      logger.warn("The workspace process stopped before the workspace started");
    }
  } else {
    await startHost({
      buildInput,
      chatsDir: localRecordsLayout(workspaceMachineDir()).chatsDir,
      findInstalledApps: findInstalledMacApps,
    });
  }
  const browserViewManager = getBrowserViewManager();
  // In the background, once the copier has looked: the upgrades that write
  // the synced stores, against the local copy.
  void upgradeWorkspaceStores({ deviceId, records: recordsCopier, rootDir });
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
  // What the workspace does in the background once it has started. Each run
  // of its host process after the first starts again what that run holds in
  // its memory alone (the look at another device's records) or may have
  // left half done (the Python packages); what the first run wrote stays.
  if (started) {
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
    // In the background too, so the first chart or spreadsheet a chat makes
    // finds its packages already there. Until it lands, `python` has what
    // `pip` installed; offline, the next chat's first Python use tries again.
    const installPythonBase = () =>
      start.ensurePythonBase().then((failure) => {
        if (failure) {
          logger.warn("Could not install the base Python packages", failure);
        }
      });
    void installPythonBase();
    onHostStarted(() => {
      installPythonBase().catch((error: unknown) => {
        logger.warn("Could not install the base Python packages", error);
      });
    });
    // The `soffice` a script finds on its PATH, where LibreOffice is
    // installed, since a launch may have made the `bin/` links anew.
    start.linkOfficeIfInstalled().catch((error: unknown) => {
      logger.warn("Could not link soffice", error);
    });
    start.linkDarklineIfInstalled().catch((error: unknown) => {
      logger.warn("Could not link darkline", error);
    });
  }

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
    const { count } =
      await hostClient().workspace.chats.agentStatus.aliveAgentCount();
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
      ({ count: chatCount } =
        await hostClient().workspace.chats.agentStatus.aliveChatCount());
    } catch (error) {
      captureServerException(error);
      return true;
    }

    const prompt = quitPrompt({
      chatCount,
      downloadNames: runningDownloadNames(),
      jobNames: await runningJobNames(),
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
          stopHost();
          // Where teardown ran out before the host shut down. Were this
          // thread stuck, the quit watchdog ends main and the host's own
          // watch on main ends it.
          workspaceHost?.kill();
          // app.exit skips everything after it, so what the windows wrote in
          // the last moments goes to disk here: the tab groups and status
          // too, where the teardown ran out before the copier's last send.
          flushKeptState();
          writeTabGroupsFileNow();
          writeSessionCookiesNow();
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
        closeBrowserSessions: fromPromise(() =>
          hostClient().internal.control.quit.closeBrowserSessions(),
        ),
        closePages: fromPromise(() => browserViewManager.closePagesForQuit()),
        finishWindows: fromPromise(() => {
          browserViewManager.saveHistoriesForQuit();
          return finishBeforeLeaving(
            getAppWindows().map((window) => window.webContents),
          );
        }),
        stopAgents: fromPromise(() =>
          hostClient()
            .internal.control.quit.stopAgents()
            .catch((error: unknown) => {
              captureServerException(error);
            }),
        ),
        stopServices: fromPromise(async () => {
          const { quit } = hostClient().internal.control;
          // Agent-started servers and watchers outlive the turn that started
          // them, so quitting is what ends them, then the shell's process and
          // the look at another device's records.
          await quit.stopServices();
          // Last, so what the agents wrote as they stopped is on disk: every
          // chat's records are landed and synced before the process goes.
          await quit.disposeRecords().catch((error: unknown) => {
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
        jobs: (await runningJobNames()).length,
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

  return { recordsCopier };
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
  buildInput: () => WorkspaceInput;
  services: MainServices;
}) {
  prepareMainForHostProcess(buildInput());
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
  supervisor = startWorkspaceHost();
  startWindowHostPorts();
  return { runs, supervisor };
}
