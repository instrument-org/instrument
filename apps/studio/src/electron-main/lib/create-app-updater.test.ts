import {
  type ProgressInfo,
  type UpdateCheckResult,
  type UpdateInfo,
} from "electron-updater";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createAppUpdater,
  StagedUpdateRejectedError,
  type UpdaterEvents,
  type UpdaterPort,
} from "./create-app-updater";
import { WAIT_AFTER_MS } from "./download-rate";
import {
  type AppUpdaterStatus,
  FAILED_POLL_RETRY_MS,
  POLL_INTERVAL_MS,
  READY_QUIET_MS,
  STAGED_POLL_INTERVAL_MS,
  SUPERSEDING_DOWNLOAD_WAIT_MS,
  VERIFY_TIMEOUT_MS,
  WAKE_CHECK_DELAY_MS,
} from "./update-status";

const CURRENT = "1.4.0";
const STAGED = "1.5.0";
const NEWER = "1.6.0";
const NEWEST = "1.7.0";

// A stand-in for electron-updater: the check resolves to whatever the test
// queued, and the events it would emit are fired by hand so ordering is explicit.
function createHarness({
  confirmQuit,
  currentVersion = CURRENT,
  downloadsAutomatically,
  installsUnattended,
  now,
  withdrawQuit,
}: {
  confirmQuit?: () => Promise<boolean>;
  currentVersion?: string;
  downloadsAutomatically?: () => boolean;
  installsUnattended?: boolean;
  now?: () => number;
  withdrawQuit?: () => void;
} = {}) {
  let handlers: undefined | UpdaterEvents;
  let nextCheck: () => Promise<null | UpdateCheckResult> = () =>
    Promise.resolve(null);

  const installs = vi.fn();
  const published: AppUpdaterStatus[] = [];
  const checks = vi.fn<(options: { download: boolean }) => void>();
  const downloads = vi.fn();
  const cancels = vi.fn();
  const recordCheck = vi.fn();

  const port: UpdaterPort = {
    cancelDownload: cancels,
    checkForUpdates: (options) => {
      checks(options);
      return nextCheck();
    },
    configureFeed: vi.fn(),
    downloadUpdate: () => {
      downloads();
      return Promise.resolve([]);
    },
    install: installs,
    isActive: () => true,
    subscribe: (next) => {
      handlers = next;
    },
  };

  const updater = createAppUpdater({
    confirmQuit,
    downloadsAutomatically,
    getCurrentVersion: () => currentVersion,
    installAsksForPassword: false,
    now,
    installNotice: undefined,
    installsUnattended,
    log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
    publish: (status) => published.push(status),
    recordCheck,
    updater: port,
    withdrawQuit,
  });

  function events() {
    if (!handlers) {
      throw new Error("createAppUpdater did not subscribe");
    }
    return handlers;
  }

  return {
    cancels,
    checks,
    downloads,
    // Drives the updater into "an update is downloaded and ready to install".
    events,
    installs,
    published,
    recordCheck,
    stage(version: string) {
      events().available(updateInfo(version));
      events().downloaded(updateInfo(version));
      published.length = 0;
    },
    // The feed answers with `version`, and reports a download when it is newer
    // than what the app already knows about.
    respondWith(version: string | undefined, downloadPromise?: Promise<never>) {
      nextCheck = () =>
        Promise.resolve(
          version === undefined ? null : foundUpdate(version, downloadPromise),
        );
    },
    respondWithFailure(error: Error) {
      nextCheck = () => Promise.reject(error);
    },
    // A feed that accepts the connection and then stalls well past the
    // pre-install timeout.
    respondWithStall() {
      nextCheck = () =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve(null);
          }, VERIFY_TIMEOUT_MS * 10);
        });
    },
    updater,
  };
}

function foundUpdate(
  version: string,
  downloadPromise?: Promise<never>,
): UpdateCheckResult {
  return {
    downloadPromise,
    isUpdateAvailable: true,
    updateInfo: updateInfo(version),
    versionInfo: updateInfo(version),
  } satisfies Partial<UpdateCheckResult> as UpdateCheckResult;
}

function progressInfo(percent: number): ProgressInfo {
  return {
    bytesPerSecond: 1,
    delta: 1,
    percent,
    total: 100,
    transferred: percent,
  };
}

function updateInfo(version: string): UpdateInfo {
  return {
    files: [],
    path: "",
    releaseDate: "2026-07-29T00:00:00.000Z",
    sha512: "",
    version,
  };
}

// Fake timers throughout: a request that finds itself superseded waits out the
// download before answering, so every deferral has a deadline to advance past.
describe("quitAndInstall", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("installs the staged build when the feed confirms it is the latest", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWith(STAGED);

    await expect(h.updater.quitAndInstall()).resolves.toEqual({
      type: "installing",
    });
    expect(h.installs).toHaveBeenCalledOnce();
    expect(h.published.at(-1)).toMatchObject({ type: "installing" });
  });

  it("defers to a newer build the pre-install check discovers", async () => {
    const h = createHarness();
    h.stage(STAGED);
    // The check that finds the newer build emits `available` for it, the way
    // electron-updater does before auto-download starts.
    h.respondWith(NEWER);

    const install = h.updater.quitAndInstall();
    h.events().available(updateInfo(NEWER));

    // The request waits for that download first; the deferral is what is left
    // when it does not land in time.
    await vi.advanceTimersByTimeAsync(SUPERSEDING_DOWNLOAD_WAIT_MS);

    await expect(install).resolves.toEqual({
      type: "deferred",
      version: NEWER,
    });
    expect(h.installs).not.toHaveBeenCalled();
  });

  it("treats the staged build as gone once a newer one starts downloading", () => {
    const h = createHarness();
    h.stage(STAGED);

    h.events().available(updateInfo(NEWER));

    // electron-updater empties its pending cache here, so the UI must stop
    // offering the old build rather than showing it as ready.
    expect(h.published.at(-1)).toMatchObject({ type: "available" });
    h.events().progress(progressInfo(40));
    expect(h.published.at(-1)).toMatchObject({ type: "downloading" });
  });

  it("never installs the old build after the superseding download fails", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.events().available(updateInfo(NEWER));
    h.events().failed(new Error("connection reset"));

    // The old artifact was wiped when the newer download started and the newer
    // one never arrived: an error, not a ready-to-install badge.
    expect(h.published.at(-1)).toMatchObject({ type: "error" });

    // Retrying keeps chasing the newer build rather than running an installer
    // that is no longer on disk.
    h.respondWith(NEWER);
    const retry = h.updater.quitAndInstall();
    await vi.advanceTimersByTimeAsync(SUPERSEDING_DOWNLOAD_WAIT_MS);

    await expect(retry).resolves.toEqual({
      type: "deferred",
      version: NEWER,
    });
    expect(h.installs).not.toHaveBeenCalled();
  });

  it("installs the staged build when the feed cannot be reached", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWithFailure(new Error("offline"));

    await expect(h.updater.quitAndInstall()).resolves.toEqual({
      type: "installing",
    });
    expect(h.installs).toHaveBeenCalledOnce();
  });

  it("still defers offline when a newer download is already in flight", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.events().downloaded(updateInfo(STAGED));
    h.events().available(updateInfo(NEWER));
    h.respondWithFailure(new Error("offline"));

    const install = h.updater.quitAndInstall();
    await vi.advanceTimersByTimeAsync(SUPERSEDING_DOWNLOAD_WAIT_MS);

    await expect(install).resolves.toEqual({
      type: "deferred",
      version: NEWER,
    });
    expect(h.installs).not.toHaveBeenCalled();
  });

  it("refuses to install a build the running app is already past", async () => {
    const h = createHarness({ currentVersion: NEWER });
    h.stage(STAGED);
    h.respondWith(STAGED);

    await expect(h.updater.quitAndInstall()).resolves.toEqual({
      type: "no-update",
    });
    expect(h.installs).not.toHaveBeenCalled();
    expect(h.published.at(-1)).toMatchObject({ type: "not-available" });
  });

  it("reports nothing to install without calling it a failure", async () => {
    const h = createHarness();
    h.respondWith(undefined);

    await expect(h.updater.quitAndInstall()).resolves.toEqual({
      type: "no-update",
    });
    expect(h.installs).not.toHaveBeenCalled();
    expect(h.published.at(-1)).toMatchObject({ type: "not-available" });
  });

  it("aborts without installing when the quit prompt is declined", async () => {
    const confirmQuit = vi.fn().mockResolvedValue(false);
    const h = createHarness({ confirmQuit });
    h.stage(STAGED);
    h.respondWith(STAGED);

    await expect(h.updater.quitAndInstall()).resolves.toEqual({
      type: "quit-canceled",
    });
    expect(h.installs).not.toHaveBeenCalled();
  });

  it("never prompts to quit for an install it then declines to run", async () => {
    const confirmQuit = vi.fn().mockResolvedValue(true);
    const h = createHarness({ confirmQuit });
    h.stage(STAGED);
    h.respondWith(NEWER);

    const install = h.updater.quitAndInstall();
    await vi.advanceTimersByTimeAsync(SUPERSEDING_DOWNLOAD_WAIT_MS);
    await install;

    expect(confirmQuit).not.toHaveBeenCalled();
  });

  it("shares one run between concurrent requests", async () => {
    const confirmQuit = vi.fn().mockResolvedValue(true);
    const h = createHarness({ confirmQuit });
    h.stage(STAGED);
    h.respondWith(STAGED);

    const [first, second] = await Promise.all([
      h.updater.quitAndInstall(),
      h.updater.quitAndInstall(),
    ]);

    expect([first, second]).toEqual([
      { type: "installing" },
      { type: "installing" },
    ]);
    expect(h.checks).toHaveBeenCalledOnce();
    expect(confirmQuit).toHaveBeenCalledOnce();
    expect(h.installs).toHaveBeenCalledOnce();
  });

  it("keeps the latch after a successful install so a late click is a no-op", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWith(STAGED);

    await h.updater.quitAndInstall();
    await h.updater.quitAndInstall();

    expect(h.installs).toHaveBeenCalledOnce();
  });

  it.each([
    ["a declined quit prompt", () => Promise.resolve(false)],
    ["a deferral", undefined],
  ])("releases the latch after %s", async (_label, confirmQuit) => {
    const h = createHarness(confirmQuit ? { confirmQuit } : {});
    h.stage(STAGED);
    h.respondWith(confirmQuit ? STAGED : NEWER);

    const first = h.updater.quitAndInstall();
    await vi.advanceTimersByTimeAsync(SUPERSEDING_DOWNLOAD_WAIT_MS);
    await first;

    // Counted rather than fixed: a deferral re-checks the feed once per round it
    // waits, so what matters is that the second request checked at all instead of
    // joining the first.
    const checksAfterFirst = h.checks.mock.calls.length;
    const second = h.updater.quitAndInstall();
    await vi.advanceTimersByTimeAsync(SUPERSEDING_DOWNLOAD_WAIT_MS);
    await second;

    expect(h.checks.mock.calls.length).toBeGreaterThan(checksAfterFirst);
  });

  // electron-updater's BaseUpdater.install() catches a missing installer or a
  // failed launch, emits `error`, and returns false instead of throwing.
  it("re-arms the retry when the install reports an error without throwing", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWith(STAGED);
    h.installs.mockImplementationOnce(() => {
      h.events().failed(new Error("No update filepath provided"));
    });

    await expect(h.updater.quitAndInstall()).resolves.toEqual({
      message: "No update filepath provided",
      type: "failed",
    });
    expect(h.published.at(-1)).toMatchObject({ type: "error" });

    await h.updater.quitAndInstall();
    expect(h.installs).toHaveBeenCalledTimes(2);
  });

  // The macOS path: MacUpdater delegates to Squirrel.Mac and re-emits its
  // failure from the native updater's own error event, which lands after
  // install() has returned and the request has already answered "installing".
  // The staged artifact failed its check and was removed, so the next check
  // downloads the build again instead of holding back for one on disk.
  it("reports a rejected artifact and downloads the build again on the next check", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWith(STAGED);
    h.installs.mockImplementationOnce(() => {
      throw new StagedUpdateRejectedError("The download didn't match.");
    });

    await expect(h.updater.quitAndInstall()).resolves.toEqual({
      message: "The download didn't match.",
      type: "failed",
    });
    expect(h.published.at(-1)).toMatchObject({ type: "error" });

    h.checks.mockClear();
    await h.updater.checkForUpdates();

    expect(h.checks).toHaveBeenCalledWith({ asked: false, download: true });
  });

  it("marks to the feed only the checks the person asked for", async () => {
    const h = createHarness();
    h.respondWith(STAGED);

    await h.updater.checkForUpdates();
    expect(h.checks).toHaveBeenLastCalledWith(
      expect.objectContaining({ asked: false }),
    );
    await h.updater.checkForUpdates({ notify: true });
    expect(h.checks).toHaveBeenLastCalledWith(
      expect.objectContaining({ asked: true }),
    );
    await h.updater.checkForUpdates();
    expect(h.checks).toHaveBeenLastCalledWith(
      expect.objectContaining({ asked: false }),
    );
  });

  it("re-arms the retry when the error lands after the install call returns", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWith(STAGED);
    h.installs.mockImplementationOnce(() => {
      setTimeout(() => {
        h.events().failed(new Error("Could not launch the installer"));
      }, 0);
    });

    await expect(h.updater.quitAndInstall()).resolves.toEqual({
      type: "installing",
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.published.at(-1)).toMatchObject({ type: "error" });

    await h.updater.quitAndInstall();

    expect(h.installs).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      "throws",
      () => {
        throw new Error("installer missing");
      },
    ],
    ["reports an error later", "later"],
  ] as const)(
    "takes back the approved quit when the install %s",
    async (_, failure) => {
      const withdrawQuit = vi.fn();
      const h = createHarness({
        confirmQuit: () => Promise.resolve(true),
        withdrawQuit,
      });
      h.stage(STAGED);
      h.respondWith(STAGED);
      h.installs.mockImplementationOnce(
        failure === "later"
          ? () => {
              setTimeout(() => {
                h.events().failed(new Error("Could not launch the installer"));
              }, 0);
            }
          : failure,
      );

      await h.updater.quitAndInstall();
      await vi.advanceTimersByTimeAsync(0);

      expect(withdrawQuit).toHaveBeenCalledOnce();
    },
  );

  it("keeps the approved quit when the install goes ahead", async () => {
    const withdrawQuit = vi.fn();
    const h = createHarness({
      confirmQuit: () => Promise.resolve(true),
      withdrawQuit,
    });
    h.stage(STAGED);
    h.respondWith(STAGED);

    await h.updater.quitAndInstall();

    expect(withdrawQuit).not.toHaveBeenCalled();
  });

  it("surfaces an install failure and re-arms the retry", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWith(STAGED);
    h.installs.mockImplementationOnce(() => {
      throw new Error("installer missing");
    });

    await expect(h.updater.quitAndInstall()).resolves.toEqual({
      message: "installer missing",
      type: "failed",
    });
    expect(h.published.at(-1)).toMatchObject({
      message: "installer missing",
      type: "error",
    });

    await h.updater.quitAndInstall();
    expect(h.installs).toHaveBeenCalledTimes(2);
  });
});

describe("pre-install check", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("installs the staged build rather than hanging on a stalled feed", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWithStall();

    const install = h.updater.quitAndInstall();
    await vi.advanceTimersByTimeAsync(VERIFY_TIMEOUT_MS + 1);

    await expect(install).resolves.toEqual({ type: "installing" });
    expect(h.installs).toHaveBeenCalledOnce();
  });

  // Timing the check out does not cancel it, so the release it was fetching can
  // still land, and with it the pending-cache wipe that deletes the artifact this
  // install was about to run.
  it("abandons the install when a newer release lands while the quit prompt is open", async () => {
    let releaseConfirm: ((quit: boolean) => void) | undefined;
    const confirmQuit = () =>
      new Promise<boolean>((resolve) => {
        releaseConfirm = resolve;
      });
    const h = createHarness({ confirmQuit });
    h.stage(STAGED);
    h.respondWithStall();

    const install = h.updater.quitAndInstall();
    await vi.advanceTimersByTimeAsync(VERIFY_TIMEOUT_MS + 1);
    expect(releaseConfirm).toBeDefined();

    h.events().available(updateInfo(NEWER));
    releaseConfirm?.(true);

    await expect(install).resolves.toEqual({
      type: "deferred",
      version: NEWER,
    });
    expect(h.installs).not.toHaveBeenCalled();
  });
});

describe("waiting out a superseding download", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("installs the superseding build once its download finishes", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWith(NEWER);

    const install = h.updater.quitAndInstall();
    h.events().available(updateInfo(NEWER));
    // Lets the pre-install check resolve, so the request is parked on the
    // download rather than still deciding.
    await vi.advanceTimersByTimeAsync(0);
    expect(h.installs).not.toHaveBeenCalled();

    h.events().downloaded(updateInfo(NEWER));

    await expect(install).resolves.toEqual({ type: "installing" });
    expect(h.installs).toHaveBeenCalledOnce();
  });

  it("confirms the quit only once the download has landed", async () => {
    const confirmQuit = vi.fn(() => Promise.resolve(true));
    const h = createHarness({ confirmQuit });
    h.stage(STAGED);
    h.respondWith(NEWER);

    const install = h.updater.quitAndInstall();
    h.events().available(updateInfo(NEWER));
    await vi.advanceTimersByTimeAsync(0);

    // Waiting must not spend the running-agents prompt on an install that has
    // not been decided yet.
    expect(confirmQuit).not.toHaveBeenCalled();

    h.events().downloaded(updateInfo(NEWER));

    await expect(install).resolves.toEqual({ type: "installing" });
    expect(confirmQuit).toHaveBeenCalledOnce();
  });

  it("keeps waiting when the build it waited for was itself superseded", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWith(NEWER);

    const install = h.updater.quitAndInstall();
    h.events().available(updateInfo(NEWER));
    await vi.advanceTimersByTimeAsync(0);

    // electron-updater will not start a second download while one is in flight,
    // so the release found mid-download is skipped and the older build is what
    // lands. Re-checking the feed is the only way to notice.
    h.events().available(updateInfo(NEWEST));
    h.events().downloaded(updateInfo(NEWER));
    h.respondWith(NEWEST);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.installs).not.toHaveBeenCalled();

    h.events().available(updateInfo(NEWEST));
    h.events().downloaded(updateInfo(NEWEST));

    await expect(install).resolves.toEqual({ type: "installing" });
    expect(h.installs).toHaveBeenCalledOnce();
  });

  it("reports the download failure when nothing can replace it", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWith(NEWER);

    const install = h.updater.quitAndInstall();
    h.events().available(updateInfo(NEWER));
    await vi.advanceTimersByTimeAsync(0);

    // The download dies and the feed is unreachable, so nothing can replace the
    // artifact that starting it already deleted. Calling that "up to date" would
    // hide a real failure behind the one status that offers no recourse.
    h.respondWithFailure(new Error("offline"));
    h.events().failed(new Error("connection reset"));

    await expect(install).resolves.toEqual({
      message: "connection reset",
      type: "failed",
    });
    expect(h.published.at(-1)).toMatchObject({
      message: "connection reset",
      type: "error",
    });
    expect(h.installs).not.toHaveBeenCalled();
  });

  it("stops waiting when the superseding download fails", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWith(NEWER);

    const install = h.updater.quitAndInstall();
    h.events().available(updateInfo(NEWER));
    await vi.advanceTimersByTimeAsync(0);

    // Settles on the failure instead of sitting out the rest of the deadline. The
    // re-check has started the download again, which is what the deferral says.
    h.events().failed(new Error("connection reset"));

    await expect(install).resolves.toEqual({
      type: "deferred",
      version: NEWER,
    });
    expect(h.installs).not.toHaveBeenCalled();
  });
});

describe("status stream", () => {
  it("keeps a ready update visible against background poll churn", async () => {
    const h = createHarness();
    h.stage(STAGED);

    await h.updater.checkForUpdates();
    h.events().available(updateInfo(STAGED));
    h.events().notAvailable(updateInfo(STAGED));
    h.events().failed(new Error("transient"));

    expect(h.published.every((status) => status.type === "downloaded")).toBe(
      true,
    );
  });

  it("publishes each status once", () => {
    const h = createHarness();
    h.stage(STAGED);

    h.events().downloaded(updateInfo(STAGED));
    h.events().downloaded(updateInfo(STAGED));

    expect(h.published).toHaveLength(0);
  });

  it("owns the download promise so a failed download cannot go unhandled", async () => {
    const h = createHarness();
    const downloadPromise = Promise.reject(new Error("download failed"));
    h.respondWith(NEWER, downloadPromise);

    await h.updater.checkForUpdates();
    await expect(downloadPromise).rejects.toThrow("download failed");
  });
});

describe("showing a staged update", () => {
  let clock = 0;
  const lastReady = (published: AppUpdaterStatus[]) =>
    published.findLast((status) => status.type === "downloaded")?.notifyUser;

  beforeEach(() => {
    clock = 0;
  });

  it("keeps an update that installs by itself quiet until it has waited a day", async () => {
    const h = createHarness({ installsUnattended: true, now: () => clock });
    h.events().available(updateInfo(STAGED));
    h.events().downloaded(updateInfo(STAGED));
    expect(lastReady(h.published)).toBe(false);

    h.respondWith(STAGED);
    clock = READY_QUIET_MS - 1;
    await h.updater.checkForUpdates();
    expect(lastReady(h.published)).toBe(false);

    clock = READY_QUIET_MS;
    await h.updater.checkForUpdates();
    expect(lastReady(h.published)).toBe(true);
  });

  it("shows an update at once where it does not install by itself", () => {
    const h = createHarness({ now: () => clock });
    h.events().available(updateInfo(STAGED));
    h.events().downloaded(updateInfo(STAGED));
    expect(lastReady(h.published)).toBe(true);
  });

  it("shows an update at once when the person checked for it", async () => {
    const h = createHarness({ installsUnattended: true, now: () => clock });
    h.respondWith(STAGED);
    await h.updater.checkForUpdates({ notify: true });
    h.events().available(updateInfo(STAGED));
    h.events().downloaded(updateInfo(STAGED));
    expect(lastReady(h.published)).toBe(true);

    // A background poll after that keeps it showing.
    await h.updater.checkForUpdates();
    expect(lastReady(h.published)).toBe(true);
  });

  it("marks an update asked for only once the person checked for it", async () => {
    const lastAsked = (published: AppUpdaterStatus[]) =>
      published.findLast((status) => status.type === "downloaded")?.asked;
    const h = createHarness({ installsUnattended: true, now: () => clock });
    h.events().available(updateInfo(STAGED));
    h.events().downloaded(updateInfo(STAGED));
    clock = READY_QUIET_MS;
    h.respondWith(STAGED);
    await h.updater.checkForUpdates();
    expect(lastAsked(h.published)).toBe(false);

    await h.updater.checkForUpdates({ notify: true });
    expect(lastAsked(h.published)).toBe(true);

    // A background poll after that keeps it asked for.
    await h.updater.checkForUpdates();
    expect(lastAsked(h.published)).toBe(true);
  });

  it("shows an update the automatic restart gave up on", () => {
    const h = createHarness({ installsUnattended: true, now: () => clock });
    h.events().available(updateInfo(STAGED));
    h.events().downloaded(updateInfo(STAGED));
    h.updater.showReady();
    expect(lastReady(h.published)).toBe(true);
  });
});

describe("downloading on check", () => {
  it("leaves the staged build alone when the feed re-offers it", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWith(STAGED);

    await h.updater.checkForUpdates();

    // electron-updater runs its whole download pass for a cached artifact too,
    // and on macOS that hands Squirrel a fresh copy to stage, un-staging the
    // build the check just confirmed.
    expect(h.checks).toHaveBeenCalledWith({ asked: false, download: false });
    expect(h.downloads).not.toHaveBeenCalled();
  });

  it("lets a check download when there is nothing staged to protect", async () => {
    const h = createHarness();
    h.respondWith(STAGED);

    await h.updater.checkForUpdates();

    expect(h.checks).toHaveBeenCalledWith({ asked: false, download: true });
    // Auto-download owns it from here; starting a second one would be a
    // duplicate of the promise the check already returned.
    expect(h.downloads).not.toHaveBeenCalled();
  });

  it("starts the download itself for a build that supersedes the staged one", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWith(NEWER);

    await h.updater.checkForUpdates();

    expect(h.downloads).toHaveBeenCalledOnce();
  });

  it("never un-stages the build the pre-install check just confirmed", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWith(STAGED);

    await expect(h.updater.quitAndInstall()).resolves.toEqual({
      type: "installing",
    });
    expect(h.checks).toHaveBeenCalledWith({ asked: true, download: false });
    expect(h.downloads).not.toHaveBeenCalled();
    expect(h.installs).toHaveBeenCalledOnce();
  });
});

describe("pollForUpdates", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("polls harder while an update waits to be installed", async () => {
    const h = createHarness();
    h.respondWith(undefined);

    h.updater.pollForUpdates();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.checks).toHaveBeenCalledTimes(1);
    expect(h.recordCheck).toHaveBeenCalledTimes(1);

    // Nothing staged yet, so the next check is a full interval away.
    await vi.advanceTimersByTimeAsync(STAGED_POLL_INTERVAL_MS);
    expect(h.checks).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(h.checks).toHaveBeenCalledTimes(2);

    h.stage(STAGED);
    await vi.advanceTimersByTimeAsync(STAGED_POLL_INTERVAL_MS);
    expect(h.checks).toHaveBeenCalledTimes(3);
  });

  it("checks shortly after the computer wakes", async () => {
    const h = createHarness();
    h.respondWith(undefined);

    h.updater.pollForUpdates();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.checks).toHaveBeenCalledTimes(1);

    h.updater.checkAfterWake();
    await vi.advanceTimersByTimeAsync(WAKE_CHECK_DELAY_MS);
    expect(h.checks).toHaveBeenCalledTimes(2);

    // Back on the normal interval from there.
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS - 1000);
    expect(h.checks).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(h.checks).toHaveBeenCalledTimes(3);
  });

  it("ignores a wake before polling starts", async () => {
    const h = createHarness();
    h.updater.checkAfterWake();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(h.checks).not.toHaveBeenCalled();
  });

  it("retries a failed check before the next full interval", async () => {
    const h = createHarness();
    h.respondWithFailure(new Error("net::ERR_NETWORK_CHANGED"));

    h.updater.pollForUpdates();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.checks).toHaveBeenCalledTimes(1);

    h.respondWith(undefined);
    await vi.advanceTimersByTimeAsync(FAILED_POLL_RETRY_MS);
    expect(h.checks).toHaveBeenCalledTimes(2);

    // The retry succeeded, so the next one is a full interval away.
    await vi.advanceTimersByTimeAsync(FAILED_POLL_RETRY_MS);
    expect(h.checks).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(h.checks).toHaveBeenCalledTimes(3);
  });

  it("keeps polling after recording a check throws", async () => {
    const h = createHarness();
    h.respondWith(undefined);
    h.recordCheck.mockImplementationOnce(() => {
      throw new Error("ENOSPC: no space left on device");
    });

    h.updater.pollForUpdates();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.checks).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(h.checks).toHaveBeenCalledTimes(2);
  });

  it("skips a poll that falls during the pre-install check", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWith(undefined);

    h.updater.pollForUpdates();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(STAGED_POLL_INTERVAL_MS - 1000);
    const before = h.checks.mock.calls.length;

    h.respondWithStall();
    void h.updater.quitAndInstall();
    // The poll comes due a second into the check, which waits out its timeout.
    await vi.advanceTimersByTimeAsync(VERIFY_TIMEOUT_MS);

    // Only the pre-install check, and the user's notify still stands.
    expect(h.checks).toHaveBeenCalledTimes(before + 1);
    expect(h.published.every((status) => status.notifyUser)).toBe(true);
  });

  it("stops checking once an install is under way", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWith(STAGED);

    h.updater.pollForUpdates();
    await vi.advanceTimersByTimeAsync(0);
    const before = h.checks.mock.calls.length;

    await h.updater.quitAndInstall();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2);

    // Only the pre-install check, never another poll.
    expect(h.checks).toHaveBeenCalledTimes(before + 1);
  });
});

describe("installing while the app is not in use", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const automatic = (confirm: (version: string) => Promise<boolean>) =>
    ({ confirm, type: "automatic" }) as const;

  it("installs with its own last look in place of the quit prompt, showing nothing until then", async () => {
    const confirmQuit = vi.fn().mockResolvedValue(true);
    const confirm = vi.fn().mockResolvedValue(true);
    const h = createHarness({ confirmQuit });
    h.stage(STAGED);
    h.respondWith(STAGED);

    await expect(h.updater.quitAndInstall(automatic(confirm))).resolves.toEqual(
      { type: "installing" },
    );
    expect(confirmQuit).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledWith(STAGED);
    expect(h.installs).toHaveBeenCalledWith({ automatic: true });
    expect(h.published.map((status) => status.type)).toEqual(["installing"]);
  });

  it("backs off without installing when the last look finds the app in use", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWith(STAGED);

    await expect(
      h.updater.quitAndInstall(automatic(() => Promise.resolve(false))),
    ).resolves.toEqual({ type: "quit-canceled" });
    expect(h.installs).not.toHaveBeenCalled();
    expect(h.published).toEqual([]);
    expect(h.updater.readiness()).toMatchObject({ type: "ready" });
  });

  it("installs the build that superseded the staged one, once it lands", async () => {
    const confirm = vi.fn().mockResolvedValue(true);
    const h = createHarness();
    h.stage(STAGED);
    h.respondWith(NEWER);

    const install = h.updater.quitAndInstall(automatic(confirm));
    await vi.advanceTimersByTimeAsync(0);
    expect(confirm).not.toHaveBeenCalled();
    h.respondWith(NEWER);
    h.events().downloaded(updateInfo(NEWER));
    await expect(install).resolves.toEqual({ type: "installing" });
    expect(confirm).toHaveBeenCalledWith(NEWER);
  });

  it.fails("installs for a click made while its own check is still on its way", async () => {
    const confirmQuit = vi.fn().mockResolvedValue(true);
    const h = createHarness({ confirmQuit });
    h.stage(STAGED);
    h.respondWith(STAGED);

    // The click puts the app in use, so the last look refuses.
    const automaticInstall = h.updater.quitAndInstall(
      automatic(() => Promise.resolve(false)),
    );
    const clicked = h.updater.quitAndInstall();
    await automaticInstall;

    await expect(clicked).resolves.toEqual({ type: "installing" });
    expect(confirmQuit).toHaveBeenCalledOnce();
  });

  it("says nothing to the person when the staged build turns out stale", async () => {
    const h = createHarness({ currentVersion: STAGED });
    h.stage(STAGED);
    h.respondWith(STAGED);

    await expect(
      h.updater.quitAndInstall(automatic(() => Promise.resolve(true))),
    ).resolves.toEqual({ type: "no-update" });
    expect(h.published.every((status) => !status.notifyUser)).toBe(true);
  });
});

describe("readiness", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("is ready once a build is staged, and busy while a newer one downloads", () => {
    vi.setSystemTime(1000);
    const h = createHarness();
    expect(h.updater.readiness()).toEqual({ type: "none" });

    h.stage(STAGED);
    expect(h.updater.readiness()).toEqual({
      stagedSince: 1000,
      type: "ready",
      version: STAGED,
    });

    vi.setSystemTime(5000);
    h.events().available(updateInfo(NEWER));
    expect(h.updater.readiness()).toEqual({ type: "busy" });

    // Waiting since the first build was staged, not since the newer one.
    h.events().downloaded(updateInfo(NEWER));
    expect(h.updater.readiness()).toEqual({
      stagedSince: 1000,
      type: "ready",
      version: NEWER,
    });
  });

  it("is busy while a check is in flight", async () => {
    const h = createHarness();
    h.stage(STAGED);
    h.respondWithStall();

    void h.updater.checkForUpdates();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.updater.readiness()).toEqual({ type: "busy" });
    await vi.advanceTimersByTimeAsync(VERIFY_TIMEOUT_MS * 10);
    expect(h.updater.readiness()).toMatchObject({ type: "ready" });
  });
});

describe("download progress", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const bytes = (transferred: number): ProgressInfo => ({
    bytesPerSecond: 0,
    delta: 0,
    percent: transferred / 1e6,
    total: 100e6,
    transferred,
  });

  it("names the version on its way and its speed over the last reports", async () => {
    const h = createHarness({ now: Date.now });
    h.events().available(updateInfo(NEWER));
    h.events().progress(bytes(0));
    expect(h.published.at(-1)).toMatchObject({
      speed: undefined,
      version: NEWER,
    });

    await vi.advanceTimersByTimeAsync(2000);
    h.events().progress(bytes(2e6));
    expect(h.published.at(-1)).toMatchObject({ speed: 1e6, version: NEWER });
  });

  it("says it is waiting once no bytes arrive for a while, and stops on the next report", async () => {
    const h = createHarness({ now: Date.now });
    h.events().available(updateInfo(NEWER));
    h.events().progress(bytes(0));
    await vi.advanceTimersByTimeAsync(1000);
    h.events().progress(bytes(1e6));

    await vi.advanceTimersByTimeAsync(WAIT_AFTER_MS - 1);
    expect(h.published.at(-1)).not.toHaveProperty("waiting");
    await vi.advanceTimersByTimeAsync(1);
    expect(h.published.at(-1)).toMatchObject({
      type: "downloading",
      waiting: true,
    });

    h.events().progress(bytes(2e6));
    expect(h.published.at(-1)).not.toHaveProperty("waiting");
  });

  it("never says waiting once the download has failed", async () => {
    const h = createHarness({ now: Date.now });
    h.events().available(updateInfo(NEWER));
    h.events().progress(bytes(0));
    h.events().failed(new Error("connection reset"));

    await vi.advanceTimersByTimeAsync(WAIT_AFTER_MS * 2);
    expect(h.published.at(-1)).toMatchObject({ type: "error" });
  });
});

describe("canceling a download", () => {
  // The person cancels NEWER partway through its download.
  function canceled() {
    const h = createHarness();
    h.events().available(updateInfo(NEWER));
    h.events().progress(progressInfo(40));
    h.updater.cancelDownload();
    expect(h.cancels).toHaveBeenCalledOnce();
    h.events().canceled(updateInfo(NEWER));
    return h;
  }

  it("leaves the canceled version alone on later polls", async () => {
    const h = canceled();
    h.respondWith(NEWER);
    await h.updater.checkForUpdates();
    // electron-updater reports the version it found either way.
    h.events().available(updateInfo(NEWER));

    expect(h.checks).toHaveBeenLastCalledWith({
      asked: false,
      download: false,
    });
    expect(h.downloads).not.toHaveBeenCalled();
    expect(h.published.at(-1)).toMatchObject({
      type: "canceled",
      updateInfo: { version: NEWER },
    });
  });

  it("downloads a version newer than the canceled one", async () => {
    const h = canceled();
    h.respondWith(NEWEST);
    await h.updater.checkForUpdates();

    expect(h.downloads).toHaveBeenCalledOnce();
  });

  it("downloads the canceled version again once the person checks", async () => {
    const h = canceled();
    h.respondWith(NEWER);
    await h.updater.checkForUpdates({ notify: true });

    expect(h.checks).toHaveBeenLastCalledWith({ asked: true, download: true });
  });
});

describe("with automatic downloads off", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const manual = () => createHarness({ downloadsAutomatically: () => false });

  it("shows a found update and leaves it for the person to download", async () => {
    const h = manual();
    h.respondWith(NEWER);
    await h.updater.checkForUpdates({ notify: true });
    h.events().available(updateInfo(NEWER));

    expect(h.checks).toHaveBeenLastCalledWith({ asked: true, download: false });
    expect(h.downloads).not.toHaveBeenCalled();
    expect(h.published.at(-1)).toMatchObject({
      type: "found",
      updateInfo: { version: NEWER },
    });
  });

  it("downloads once the person presses Download", async () => {
    const h = manual();
    h.respondWith(NEWER);
    await h.updater.downloadUpdate();

    expect(h.checks).toHaveBeenLastCalledWith({ asked: true, download: true });
  });

  it("installs the staged build without waiting on a newer one nobody is downloading", async () => {
    const h = manual();
    h.stage(STAGED);
    h.respondWith(NEWER);

    await expect(h.updater.quitAndInstall()).resolves.toEqual({
      type: "installing",
    });
  });
});
