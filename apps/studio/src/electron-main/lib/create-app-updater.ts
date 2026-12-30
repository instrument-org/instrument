import {
  type ProgressInfo,
  type UpdateCheckResult,
  type UpdateInfo,
} from "electron-updater";

import { createDownloadRate } from "./download-rate";
import {
  type AppUpdaterStatus,
  createUpdatePhase,
  type InstallDecision,
  type InstallOutcome,
  isNewerVersion,
  isSameStatus,
  nextPollDelayMs,
  resolveInstallDecision,
  READY_QUIET_MS,
  resolveStatus,
  SUPERSEDING_DOWNLOAD_WAIT_MS,
  VERIFY_TIMEOUT_MS,
  WAKE_CHECK_DELAY_MS,
} from "./update-status";

export interface AppUpdaterHandle {
  // Whether the updater can stop a download partway (`cancelDownload`).
  canCancelDownload: boolean;
  // Stops the download in flight. Polls leave that version alone until the
  // person checks for updates themselves.
  cancelDownload: () => void;
  // Downloads the update the feed offers, for one automatic downloads left
  // alone or the person canceled.
  downloadUpdate: () => Promise<void>;
  // Brings the next poll forward to just after the computer wakes.
  checkAfterWake: () => void;
  checkForUpdates: (options?: { notify?: boolean }) => Promise<void>;
  getStatus: () => AppUpdaterStatus | null;
  // Whether installing asks for the person's password, so the app can say so
  // before they start it.
  installAsksForPassword: boolean;
  // Whether a staged update installs by itself the next time the person
  // steps away, so the app can say the button only does it sooner.
  installsUnattended: boolean;
  pollForUpdates: () => void;
  quitAndInstall: (mode?: AutomaticInstall) => Promise<InstallOutcome>;
  // Whether a staged update could be installed right now, for the restart
  // that installs it while the app is not in use.
  readiness: () => UpdateReadiness;
  // Shows the staged update as ready now, for one the automatic restart has
  // given up on.
  showReady: () => void;
}

// An install nobody asked for: it shows no dialog and stays quiet until the
// install is decided. `confirm` takes the quit prompt's place, as the last
// look before committing to install `version`; false calls the install off as
// a canceled quit.
type AutomaticInstall = {
  confirm: (version: string) => Promise<boolean>;
  type: "automatic";
};

type UpdateReadiness =
  | { stagedSince: number; type: "ready"; version: string }
  | { type: "busy" }
  | { type: "none" };

// Every event electron-updater emits that changes what we can act on. Named for
// what it means to us rather than for electron-updater's wire names, so the
// mapping lives in one adapter instead of being spread through the reducer.
export interface UpdaterEvents {
  available: (info: UpdateInfo) => void;
  canceled: (info: UpdateInfo) => void;
  downloaded: (info: UpdateInfo) => void;
  failed: (error: Error) => void;
  notAvailable: (info: UpdateInfo) => void;
  progress: (progress: ProgressInfo) => void;
}

/**
 * The header a check the person asked for carries to the release feed. The
 * rollout Worker in front of the `latest` feeds answers a check with it with
 * the newest release, whatever share of copies a gradual rollout has reached
 * so far: a person who asks for an update gets it.
 */
export const ASKED_CHECK_HEADER = "x-update-asked";

// The slice of electron-updater this module drives. Narrow on purpose: it is the
// seam tests replace, and every member is a real side effect on a process-wide
// singleton.
export interface UpdaterPort {
  // Stops the download in flight, which then reports `canceled`. Missing
  // where the download can't be stopped partway (Velopack's).
  cancelDownload?: () => void;
  // `download` gates electron-updater's auto-download for this check alone; see
  // `runCheck` for why a check is not always allowed to fetch what it finds.
  // `asked` is a check the person asked for, which the port marks to the
  // feed with `ASKED_CHECK_HEADER`.
  checkForUpdates: (options: {
    asked: boolean;
    download: boolean;
  }) => Promise<null | UpdateCheckResult>;
  // Re-applied before every check so a release-channel change takes effect
  // without a restart.
  configureFeed: () => void;
  // Downloads the update the last check found. Only meaningful after a check
  // that ran with `download: false`.
  downloadUpdate: () => Promise<unknown>;
  // Quits and applies the staged build. Never returns on the happy path.
  // Throws StagedUpdateRejectedError when the staged artifact is not the one
  // the feed published, which the next check downloads again. `automatic`
  // installs without the installer's own window where it has one.
  install: (options: { automatic: boolean }) => void;
  isActive: () => boolean;
  subscribe: (handlers: UpdaterEvents) => void;
}

/**
 * The staged artifact failed the check made right before installing it, and is
 * gone: what was staged is no longer there to install.
 */
export class StagedUpdateRejectedError extends Error {
  override name = "StagedUpdateRejectedError";
}

// Why a parked install request stopped waiting. Carried out of the event rather
// than read back off the phase afterwards: `failed` clears `pendingNewer`, so by
// the time the wait resumes nothing distinguishes a download that died from one
// that was never in flight.
type DownloadSettled =
  | { message: string; type: "failed" }
  | { type: "canceled" }
  | { type: "downloaded" }
  | { type: "timeout" };

interface UpdaterLogger {
  error: (message: string, ...args: unknown[]) => void;
  info: (message: string) => void;
  warn: (message: string, ...args: unknown[]) => void;
}

export function createAppUpdater({
  confirmQuit,
  downloadsAutomatically = () => true,
  farewell,
  getCurrentVersion,
  now = Date.now,
  withdrawQuit,
  installAsksForPassword,
  installNotice,
  installsUnattended = false,
  log,
  publish,
  recordCheck,
  updater,
}: {
  // Returns false to abort the install when the user cancels the running-agents
  // warning.
  confirmQuit?: () => Promise<boolean>;
  // The person's choice in About, read at every check. Off, an update waits
  // for them to download it.
  downloadsAutomatically?: () => boolean;
  // Runs once the install is decided and shown, before the quit: long enough
  // for the person to see the app restarting rather than vanish mid-click.
  farewell?: () => Promise<void>;
  getCurrentVersion: () => string;
  installAsksForPassword: boolean;
  now?: () => number;
  // Platform copy shown while the install runs, where it takes long enough to
  // need explaining.
  installNotice: string | undefined;
  installsUnattended?: boolean;
  log: UpdaterLogger;
  publish: (status: AppUpdaterStatus) => void;
  recordCheck: () => void;
  updater: UpdaterPort;
  // Takes back what `confirmQuit` approved when the install it approved does
  // not happen after all, so a later close asks about running agents again.
  withdrawQuit?: () => void;
}): AppUpdaterHandle {
  const phase = createUpdatePhase();
  let status: AppUpdaterStatus | null = null;
  let notify = false;
  let installRequest: null | Promise<InstallOutcome> = null;
  // The person clicked to install while an automatic install was under way,
  // which makes it theirs from its next step: it asks and tells as theirs.
  let personJoined = false;
  let pollTimer: NodeJS.Timeout | undefined;
  // The version whose download the person canceled: polls neither download
  // it nor show it as on its way, until the person checks for updates.
  let declined: string | undefined;
  // The person pressed Download, so the next check downloads what it finds
  // whatever `downloadsAutomatically` says. Cleared once a download ends.
  let downloadAsked = false;

  // Whether a check that finds `version` downloads it: newer than the staged
  // build and the declined one, and either downloads are automatic or the
  // person asked.
  const fetches = (version: string) =>
    isNewerVersion({ baseline: phase.staged?.version, candidate: version }) &&
    isNewerVersion({ baseline: declined, candidate: version }) &&
    (downloadAsked || downloadsAutomatically());
  const downloadRate = createDownloadRate();
  // Fires when the download in flight has been quiet long enough to say it is
  // waiting for the network.
  let waitTimer: NodeJS.Timeout | undefined;
  let polling = false;
  let lastCheckFailed = false;
  // A check in flight, background polls included, which may be about to
  // download over what is staged.
  let checking = 0;
  // When an update was first staged in this process. Kept through a newer
  // build superseding it, so a steady stream of releases does not keep
  // resetting how long an update has been waiting.
  let stagedSince: number | undefined;
  // Whether the staged update shows as ready (`notifyUser` on `downloaded`)
  // ahead of `READY_QUIET_MS`: the person asked (a check or an install of
  // their own), or the automatic restart gave up on it.
  let readyShown = false;
  // Whether the person checked for or installed the staged update, so it
  // shows in the sidebar's top row (`asked` on `downloaded`).
  let readyAsked = false;
  // Set by the `failed` handler when an install attempt reports an error.
  // electron-updater catches a missing installer or a failed launch, emits
  // `error`, and returns normally instead of throwing, so this is the only
  // signal that `updater.install()` did not take.
  let installFailure: null | string = null;

  // Read-and-clear, so one attempt is never judged by an earlier one's failure.
  const takeInstallFailure = () => {
    const failure = installFailure;
    installFailure = null;
    return failure;
  };

  // Install requests parked on a download that superseded the staged build. Woken
  // by every terminal download event, not just success, so a failed or canceled
  // download ends the wait instead of sitting out the whole deadline.
  let downloadWaiters: ((settled: DownloadSettled) => void)[] = [];

  const wakeDownloadWaiters = (settled: DownloadSettled) => {
    const waiters = downloadWaiters;
    downloadWaiters = [];
    for (const wake of waiters) {
      wake(settled);
    }
  };

  // Resolves when the download in flight reaches any terminal state, or when
  // `timeoutMs` runs out, whichever comes first.
  const awaitDownloadSettled = async (timeoutMs: number) => {
    let onSettled: ((settled: DownloadSettled) => void) | undefined;
    // Registered synchronously, before the first suspension point, so a download
    // that settles while this is being set up cannot be missed.
    const settled = new Promise<DownloadSettled>((resolve) => {
      onSettled = resolve;
      downloadWaiters.push(resolve);
    });
    const timer = setTimeout(() => onSettled?.({ type: "timeout" }), timeoutMs);
    try {
      return await settled;
    } finally {
      clearTimeout(timer);
      downloadWaiters = downloadWaiters.filter((it) => it !== onSettled);
    }
  };

  // Where an update installs by itself, it shows as ready only once it has
  // waited `READY_QUIET_MS`, re-read on every status, so a staged poll is
  // what brings the pill up once that passes.
  const showsReady = () => {
    if (notify) {
      readyShown = true;
      readyAsked = true;
    }
    return (
      !installsUnattended ||
      readyShown ||
      (stagedSince !== undefined && now() - stagedSince >= READY_QUIET_MS)
    );
  };

  const setStatus = (next: AppUpdaterStatus) => {
    if (next.type !== "downloading") {
      clearTimeout(waitTimer);
      downloadRate.reset();
    }
    const settled = resolveStatus({ next, phase });
    const resolved =
      settled.type === "downloaded"
        ? { ...settled, notifyUser: showsReady(), asked: readyAsked }
        : settled;
    if (status && isSameStatus(status, resolved)) {
      return;
    }
    status = resolved;
    publish(resolved);
  };

  // A check that finds an update runs electron-updater's whole download pass,
  // cached artifact or not. On macOS that pass rebuilds the local proxy server
  // Squirrel.Mac streams the staged build from and points Squirrel at the new
  // one, restarting staging from zero; until Squirrel finishes, `quitAndInstall`
  // has nothing to apply and the app relaunches on the version it was already
  // running. So a check only downloads when there is something to fetch: nothing
  // staged yet, or a build newer than the one on disk.
  //
  // electron-updater also hands back the auto-download promise on the check
  // result and never attaches a rejection handler of its own, so a failed
  // download would surface as an unhandled rejection in the main process. The
  // `failed` event reports it to the user; this takes ownership and separates a
  // download failure from a check failure in the log, which that event cannot do.
  const runCheck = async () => {
    // Read before the check: the `available` handler clears `staged` as soon as
    // it sees a newer build.
    const stagedVersion = phase.staged?.version;
    const autoDownload =
      !stagedVersion &&
      !declined &&
      (downloadAsked || downloadsAutomatically());
    checking += 1;
    const result = await updater
      // `notify` is set only by a check the person asked for
      // (`checkForUpdates({ notify: true })`) or the restart they pressed.
      .checkForUpdates({ asked: notify, download: autoDownload })
      .finally(() => {
        checking -= 1;
      });

    let download: null | Promise<unknown> = result?.downloadPromise ?? null;
    if (
      !autoDownload &&
      result?.isUpdateAvailable &&
      fetches(result.updateInfo.version)
    ) {
      // The check was held back from downloading, so the build that supersedes
      // the staged one needs an explicit start; a deferred install waits on it.
      log.info(
        `Downloading ${result.updateInfo.version} over the staged build`,
      );
      download = updater.downloadUpdate();
    }

    if (download) {
      void download.catch((error: unknown) => {
        log.info(`Update download did not complete: ${String(error)}`);
      });
    }
    return result;
  };

  updater.subscribe({
    available: (info) => {
      log.info(`Update available: ${info.version}`);
      if (info.version === declined) {
        setStatus({ notifyUser: notify, type: "canceled", updateInfo: info });
        return;
      }
      // Left for the person: what is staged stays staged, as no download
      // starts to replace it.
      if (
        isNewerVersion({
          baseline: phase.staged?.version,
          candidate: info.version,
        }) &&
        !fetches(info.version)
      ) {
        setStatus({ notifyUser: notify, type: "found", updateInfo: info });
        return;
      }
      if (
        isNewerVersion({
          baseline: phase.staged?.version,
          candidate: info.version,
        })
      ) {
        phase.pendingNewer = info;
        // electron-updater empties its pending cache the moment a different
        // version starts downloading, so whatever was staged is already gone
        // from disk. Claiming otherwise would offer an install that cannot run.
        phase.staged = null;
      } else {
        // The feed re-offers the staged build on every poll; that is not a
        // superseding download.
        phase.pendingNewer = null;
      }
      setStatus({ notifyUser: notify, type: "available", updateInfo: info });
    },
    canceled: (info) => {
      log.info(`Update canceled: ${info.version}`);
      downloadAsked = false;
      phase.pendingNewer = null;
      setStatus({ notifyUser: notify, type: "canceled", updateInfo: info });
      wakeDownloadWaiters({ type: "canceled" });
    },
    downloaded: (info) => {
      log.info(`Update downloaded: ${info.version}`);
      declined = undefined;
      downloadAsked = false;
      phase.pendingNewer = null;
      phase.staged = info;
      stagedSince ??= now();
      // `setStatus` decides whether it shows (`showsReady`).
      setStatus({ notifyUser: true, type: "downloaded", updateInfo: info });
      // A check resolves when the *check* completes, so the poll that found this
      // build scheduled its successor while nothing was staged yet. Re-arm now
      // or the tighter staged interval would almost never apply.
      schedulePoll();
      wakeDownloadWaiters({ type: "downloaded" });
    },
    failed: (error) => {
      log.error("Updater error:", error);
      downloadAsked = false;
      phase.pendingNewer = null;
      if (phase.installing) {
        installFailure = error.message;
        withdrawQuit?.();
        // The request that started this install is holding the latch on an
        // outcome of `installing`, which only stays true if the app is on its
        // way out. It is not: this is the failure saying so, and on macOS it
        // arrives after `updater.install()` has already returned, so nothing
        // downstream of that call will correct the outcome. Releasing here is
        // what re-arms the install button; without it the update stays staged
        // and every later click joins a request that resolved long ago.
        installRequest = null;
      }
      // Published before the latch clears, so a failed install surfaces as an
      // error instead of collapsing back into the staged-update status.
      setStatus({
        message: error.message,
        notifyUser: phase.installing || notify,
        type: "error",
      });
      phase.installing = false;
      wakeDownloadWaiters({ message: error.message, type: "failed" });
    },
    notAvailable: (info) => {
      log.info("Update not available");
      phase.pendingNewer = null;
      setStatus({
        notifyUser: notify,
        type: "not-available",
        updateInfo: info,
      });
    },
    progress: (progress) => {
      log.info(
        `Download progress: ${progress.percent}%, ${progress.transferred}/${progress.total}`,
      );
      downloadRate.add(now(), progress.transferred);
      const downloading = {
        notifyUser: notify,
        progress,
        speed: downloadRate.bytesPerSecond(),
        type: "downloading",
        version: phase.pendingNewer?.version,
      } satisfies AppUpdaterStatus;
      setStatus(downloading);
      clearTimeout(waitTimer);
      waitTimer = setTimeout(() => {
        setStatus({ ...downloading, waiting: true });
      }, downloadRate.waitAfterMs());
    },
  });

  const checkForUpdates = async ({
    notify: shouldNotify,
  }: { notify?: boolean } = {}) => {
    notify = shouldNotify ?? false;
    if (notify) {
      declined = undefined;
    }
    updater.configureFeed();

    setStatus({ notifyUser: notify, type: "checking" });

    if (!updater.isActive()) {
      setStatus({ notifyUser: notify, type: "inactive", updateInfo: null });
      return;
    }

    try {
      await runCheck();
      lastCheckFailed = false;
    } catch (error) {
      lastCheckFailed = true;
      // The `failed` event already published this; the throw is the same failure
      // arriving a second way.
      log.error("Error checking for updates:", error);
    }
  };

  // The pre-install check: what does the feed advertise right now? Returns
  // undefined when it cannot be reached, because an unreachable feed must not
  // strand the user on a build they have already downloaded.
  // `quiet` for an automatic install, which shows nothing until it is decided.
  const verifyLatestVersion = async ({ quiet }: { quiet: boolean }) => {
    if (!updater.isActive()) {
      return;
    }

    updater.configureFeed();
    phase.verifying = true;
    if (!quiet) {
      notify = true;
      setStatus({ notifyUser: true, type: "checking" });
    }

    try {
      const result = await withTimeout(runCheck(), VERIFY_TIMEOUT_MS);
      const version = result?.updateInfo.version;
      // A newer build left for the person to download is no reason to wait:
      // the staged one installs.
      if (
        version &&
        isNewerVersion({
          baseline: phase.staged?.version,
          candidate: version,
        }) &&
        phase.pendingNewer?.version !== version &&
        !fetches(version)
      ) {
        return;
      }
      return version;
    } catch (error) {
      log.warn(
        "Pre-install update check failed, using the staged build:",
        error,
      );
      return;
    } finally {
      phase.verifying = false;
    }
  };

  // Decides against the phase as it stands right now. `latestVersion` is what the
  // feed said moments ago, or undefined to decide from local state alone.
  const decideFromPhase = (latestVersion: string | undefined) =>
    resolveInstallDecision({
      currentVersion: getCurrentVersion(),
      latestVersion,
      pendingVersion: phase.pendingNewer?.version,
      stagedVersion: phase.staged?.version,
    });

  // Publishes and reports everything that is not "go ahead and install", so the
  // decision can be re-run without duplicating how each answer is handled.
  const reportNonInstall = (
    decision: Exclude<InstallDecision, { type: "install" }>,
    { notifyUser }: { notifyUser: boolean },
  ): InstallOutcome => {
    switch (decision.type) {
      case "defer": {
        log.info(
          `Deferring install: ${decision.version} supersedes the staged build`,
        );
        // autoDownload has already started the newer build; its download status
        // is what the user sees, and the install lands on the next request.
        return { type: "deferred", version: decision.version };
      }
      // Both mean "there is nothing here to install", which is a fact about the
      // release feed rather than a failure, so neither shows the user an error.
      case "nothing-staged": {
        log.warn("Install requested with no staged update");
        setStatus({
          notifyUser,
          type: "not-available",
          updateInfo: null,
        });
        return { type: "no-update" };
      }
      case "stale-staged": {
        log.warn(
          `Discarding staged ${decision.version}: ${getCurrentVersion()} is already installed`,
        );
        phase.staged = null;
        stagedSince = undefined;
        readyShown = false;
        readyAsked = false;
        setStatus({
          notifyUser,
          type: "not-available",
          updateInfo: null,
        });
        return { type: "no-update" };
      }
    }
  };

  const reportInstallFailure = (message: string): InstallOutcome => {
    log.error("Error quitting and installing:", message);
    withdrawQuit?.();
    // Published before the latch clears, then cleared so the retry and the
    // before-quit warning are both live again.
    setStatus({ message, notifyUser: true, type: "error" });
    phase.installing = false;
    return { message, type: "failed" };
  };

  const runInstall = async (
    mode: AutomaticInstall | undefined,
  ): Promise<InstallOutcome> => {
    const isQuiet = () => mode?.type === "automatic" && !personJoined;
    // Verified before the quit prompt, so discovering a superseded build never
    // costs the user a "quit with agents running?" dialog for an install that
    // then does not happen.
    let decision = decideFromPhase(
      await verifyLatestVersion({ quiet: isQuiet() }),
    );

    // Being superseded is a race the user never asked to manage: the replacement
    // is already downloading, so wait it out and install that instead of handing
    // back a deferral they have to answer with a second click.
    //
    // Each round re-checks the feed rather than trusting local state, because
    // electron-updater will not begin a second download while one is in flight:
    // a newer release found mid-download is skipped, so the build that lands can
    // itself already be superseded. Re-verifying picks that up and starts the
    // download the earlier check declined to.
    //
    // Bounded twice over. The deadline covers a download that stalls, and
    // requiring a strictly newer target each round covers one that keeps failing
    // and being re-offered at the same version.
    const waitUntilMs = Date.now() + SUPERSEDING_DOWNLOAD_WAIT_MS;
    let waitedFor: string | undefined;
    while (decision.type === "defer" && decision.version !== waitedFor) {
      const remainingMs = waitUntilMs - Date.now();
      if (remainingMs <= 0) {
        break;
      }
      log.info(`Waiting for ${decision.version} to download before installing`);
      waitedFor = decision.version;
      const settled = await awaitDownloadSettled(remainingMs);
      decision = decideFromPhase(
        await verifyLatestVersion({ quiet: isQuiet() }),
      );

      // Starting that download already deleted the artifact it replaced, so a
      // failure with nothing on offer to replace it leaves the app with neither.
      // `nothing-staged` would publish "up to date" over the error, which is the
      // one status carrying no recourse. Reachable whenever the re-check is as
      // offline as the download was.
      if (settled.type === "failed" && decision.type === "nothing-staged") {
        log.warn(
          `Nothing left to install after ${waitedFor} failed to download`,
        );
        setStatus({
          message: settled.message,
          notifyUser: true,
          type: "error",
        });
        return { message: settled.message, type: "failed" };
      }
    }

    if (decision.type !== "install") {
      return reportNonInstall(decision, { notifyUser: !isQuiet() });
    }

    // Confirmed after the version check and before the `installing` latch, so a
    // cancel leaves the badge on `downloaded`. before-quit then sees the
    // `installing` status and skips a second prompt. An automatic install asks
    // no one: its own last look stands in for the prompt, and a click while
    // it looks is asked as the person's.
    const asksNoOne = isQuiet();
    const approved =
      asksNoOne && mode !== undefined
        ? (await mode.confirm(decision.version)) ||
          (personJoined && (await (confirmQuit?.() ?? true)))
        : await (confirmQuit?.() ?? true);
    const quiet = isQuiet();
    if (!approved) {
      return { type: "quit-canceled" };
    }

    // The confirmation is a dialog the user can sit on, and the timed-out check
    // above was never cancelled, so a newer release can land while it is open and
    // take the chosen artifact with it. Re-decide from local state, which cannot
    // block, rather than install something that is no longer on disk.
    const confirmed = decideFromPhase(undefined);
    if (confirmed.type !== "install") {
      withdrawQuit?.();
      return reportNonInstall(confirmed, { notifyUser: !quiet });
    }

    installFailure = null;
    phase.installing = true;
    try {
      setStatus({
        notice: installNotice,
        notifyUser: true,
        type: "installing",
      });
      await farewell?.();
      log.info(
        quiet
          ? "Quitting to install the staged update while the app is not in use"
          : "Quitting to install the staged update",
      );
      updater.install({ automatic: quiet });
    } catch (error) {
      // Only a genuine throw lands here; the `failed` event is the usual path.
      // A rejected artifact has been removed, so nothing is staged any more,
      // and the next check downloads the build again rather than holding back
      // for one already on disk.
      if (error instanceof StagedUpdateRejectedError) {
        phase.staged = null;
        stagedSince = undefined;
        readyShown = false;
        readyAsked = false;
      }
      return reportInstallFailure(
        error instanceof Error ? error.message : String(error),
      );
    }

    const failure = takeInstallFailure();
    // The `failed` handler has already published the error and released the
    // latch, so this only has to stop reporting an install that did not start.
    return failure
      ? { message: failure, type: "failed" }
      : { type: "installing" };
  };

  const runPoll = async () => {
    // Nothing to learn once the app is on its way out, but keep the timer alive
    // so a failed install resumes polling. Nor during the pre-install check,
    // which is already asking the feed, and on the user's behalf: a background
    // check would clear the notify the user's click set.
    if (!phase.installing && !phase.verifying) {
      // A throw here must not skip the reschedule below, or polling stops for
      // the life of the process. Recording the check writes preferences, which
      // fails on a full disk.
      try {
        await checkForUpdates();
        recordCheck();
      } catch (error) {
        log.error("Update poll failed:", error);
      }
    }
    schedulePoll();
  };

  function schedulePoll(
    delayMs = nextPollDelayMs({
      hasStagedUpdate: phase.staged !== null,
      lastCheckFailed,
    }),
  ) {
    if (!polling) {
      return;
    }
    clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      void runPoll();
    }, delayMs);
  }

  return {
    canCancelDownload: updater.cancelDownload !== undefined,
    cancelDownload: () => {
      const version = phase.pendingNewer?.version;
      if (!version || !updater.cancelDownload) {
        return;
      }
      log.info(`Canceling the download of ${version}`);
      declined = version;
      updater.cancelDownload();
    },
    downloadUpdate: () => {
      declined = undefined;
      downloadAsked = true;
      return checkForUpdates({ notify: true });
    },
    checkAfterWake: () => {
      if (polling) {
        log.info("Woke from sleep, checking for updates shortly");
        schedulePoll(WAKE_CHECK_DELAY_MS);
      }
    },
    checkForUpdates,
    getStatus: () => status,
    installAsksForPassword,
    installsUnattended,

    pollForUpdates: () => {
      polling = true;
      void runPoll();
    },

    readiness: () => {
      if (
        installRequest ||
        checking > 0 ||
        phase.installing ||
        phase.verifying ||
        phase.pendingNewer
      ) {
        return { type: "busy" };
      }
      if (!phase.staged || stagedSince === undefined) {
        return { type: "none" };
      }
      return {
        stagedSince,
        type: "ready",
        version: phase.staged.version,
      };
    },

    showReady: () => {
      if (readyShown) {
        return;
      }
      readyShown = true;
      if (status?.type === "downloaded") {
        setStatus(status);
      }
    },

    quitAndInstall: (mode) => {
      // Latched before the first await, and shared rather than dropped: the
      // toolbar badge and the Settings button can both fire, and two runs would
      // mean two feed checks, two quit prompts, and two installers.
      if (installRequest) {
        log.info("Install already requested, joining the in-flight request");
        if (mode === undefined) {
          personJoined = true;
        }
        return installRequest;
      }
      log.info("Install requested");
      personJoined = false;

      const request = runInstall(mode).then(
        (outcome) => {
          // Hold the latch only while the app is on its way out. Every other
          // outcome has to leave the button usable.
          if (outcome.type !== "installing") {
            installRequest = null;
          }
          return outcome;
        },
        (error: unknown) => {
          installRequest = null;
          throw error;
        },
      );
      installRequest = request;
      return request;
    },
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  // Promise.race subscribes to `promise`, so a later rejection stays handled.
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}
