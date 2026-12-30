/// <reference types="electron-vite/node" />

// The main process's entry. It loads the app in stages: what has to come
// before `ready`, the first window, then the rest. Whatever this file imports
// statically loads before any of those, so it imports nothing of the app's
// but the launch's clock, where its data goes, the crash capture, how the
// launches before this one went, the keyring's check and the temp folder's
// name.
import { app, safeStorage } from "electron";

import { hasKeyring } from "./lib/keyring";
import { noteReady } from "./lib/launch-clock";
import {
  recoveryReason,
  STARTUP_NOTES,
  unreportedFailure,
} from "./lib/startup-history";
import {
  closeStartupStages,
  noteStage,
  noteStartupLine,
  pastLaunches,
  startCrashCapture,
  waitForAnswer,
} from "./lib/startup-stages";
import { writeTempFolderInFull } from "./lib/temp-folder-in-full";
import { configureUserDataDirectory } from "./lib/user-data-dir";
import { startedByShellPathProbe } from "@instrument-org/workspace/shell-path-probe";
import { testCopy } from "@instrument-org/workspace/test-copy";

// The app's `bin/node` is this program, so a login shell reading the person's
// PATH whose rc files run `node` starts it; each such launch would start a
// login shell of its own, and so on until the computer runs out of processes.
// An orderly exit, so the startup log never counts it as a launch that failed.
if (startedByShellPathProbe()) {
  process.exit(0);
}

// Before the rest of the app, some of which reads the temp folder as it loads.
if (process.platform === "win32") {
  writeTempFolderInFull();
}

void app.whenReady().then(noteReady);

// Velopack starts the Windows app to run its install and update hooks, which
// end the process; they are answered before anything of the app loads.
if (process.platform === "win32") {
  const { answerVelopackLaunch } = await import("./lib/velopack");
  answerVelopackLaunch();
}

// The crash reporter starts before anything else of the app loads, since
// Electron leaves the main process without one until it does; its dumps go
// in the data folder, so that is settled first. After Velopack's hooks,
// which would otherwise start its handler only to end the process.
configureUserDataDirectory();
startCrashCapture(app);

/**
 * Opens the recovery window in this launch's place when the app has not been
 * opening (`startup-history.ts`). Anything that goes wrong in here leaves the
 * launch to go on as usual.
 */
async function opensRecoveryInstead(): Promise<boolean> {
  try {
    const { context, launches } = pastLaunches(app);
    const reason = recoveryReason(launches, context);
    if (!reason) {
      return false;
    }
    const { startRecovery } = await import("./lib/start-recovery");
    startRecovery({ context, launches, reason });
    return true;
  } catch (error) {
    noteStartupLine(`couldn't start the recovery window: ${String(error)}`);
    return false;
  }
}

/**
 * Has Help offer to report the launch before this one, when it died while
 * starting. Once the app is open, so a launch that dies too leaves it to the
 * recovery window.
 */
async function offerFailedStartReport() {
  try {
    const { context, launches } = pastLaunches(app);
    const launch = unreportedFailure(launches, context);
    if (launch) {
      const { recordFailedStart } = await import("./lib/problem-reports");
      recordFailedStart(launch);
    }
  } catch (error) {
    console.error("Could not record the launch that didn't open", error);
  }
}

async function startApp() {
  // On a packaged Mac build, the keychain's Safe Storage item is put back from
  // a stash a 2.x build's handoff left, and checked for whether reading it
  // asks, before anything of the app loads that could read it.
  if (process.platform === "darwin" && app.isPackaged) {
    noteStage("check-keychain");
  }
  const keychain =
    process.platform === "darwin" && app.isPackaged
      ? await import("./lib/keychain-check").then(({ checkKeychainAtLaunch }) =>
          checkKeychainAtLaunch(),
        )
      : undefined;

  // Awaited at the top level, since Electron holds `ready` until it is done:
  // what has to happen before `ready` happens there.
  noteStage("load-startup-modules");
  const {
    forkHostEarly,
    gotTheLock,
    handleBootFailure,
    lockfile,
    noteLostLock,
    opensAsUsual,
    showEarlyWindow,
  } = await import("./before-ready");

  if (gotTheLock) {
    noteStage("wait-for-ready");
    // The first window comes up as soon as Electron is ready, and the rest of
    // the app loads after it. Loading it before `ready` would hold `ready`
    // back by as long as it takes.
    void app
      .whenReady()
      .then(async () => {
        // On a first launch, safeStorage and the cookie store can each find no
        // Keychain key and each make one, the second replacing the first, so
        // what the first encrypted can't be read on the next launch. Asking
        // safeStorage first makes the one key before any cookie is read.
        // Where that read would ask, the keychain guide comes first and has
        // it ask, except in a test copy with its own folder.
        if (keychain?.item === "asks" && !testCopy()?.folder) {
          const { guideKeychainPrompt } =
            await import("./windows/keychain-guide");
          await waitForAnswer(() =>
            guideKeychainPrompt({
              readKeychain: () => hasKeyring(),
              stillAsks: async () =>
                (
                  await import("./lib/keychain-check").then(
                    ({ checkKeychainAtLaunch }) => checkKeychainAtLaunch(),
                  )
                )?.item === "asks",
            }),
          );
        } else if (process.platform === "darwin" && app.isPackaged) {
          const read = () => hasKeyring();
          // The Mac may still ask, as to unlock the keychain or where the
          // check couldn't tell, and holds the launch until it is answered.
          if (keychain?.item === "readable") {
            await read();
          } else {
            await waitForAnswer(read);
          }
        }
        noteStage("show-first-window");
        try {
          showEarlyWindow();
        } catch (error) {
          // It comes up with the others instead.
          console.error("Could not show the first window early", error);
        }
        // The workspace's process loads its code while main loads its own.
        if (opensAsUsual()) {
          forkHostEarly();
        }
        noteStage("load-rest-of-main");
        const { opened } = await import("./index");
        // Most of what can go wrong is still to come: the workspace starts
        // after the module has loaded.
        await opened;
        closeStartupStages();
        void offerFailedStartReport();
        // What the helper found about why the keychain asked, for the main
        // log a problem report sends.
        if (keychain?.item === "asks") {
          console.warn(
            `Keychain check at launch: item asks\n${keychain.output}`,
          );
        }
        // The store Chromium settled on, which names one even where it could
        // not be reached, and whether it gave a key.
        if (process.platform === "linux") {
          const backend = safeStorage.getSelectedStorageBackend();
          if (await hasKeyring()) {
            console.info(`Keyring: ${backend}, encryption available`);
          } else {
            console.warn(
              `Keyring: ${backend}, encryption unavailable, so keys and sign-ins are not saved`,
            );
          }
        }
      })
      .catch(handleBootFailure);
  } else {
    // A lock loser has no application state to tear down. Exit synchronously
    // so quit handlers cannot keep it alive long enough to enter primary
    // startup.
    noteLostLock(lockfile);
    noteStartupLine(STARTUP_NOTES.handedOver);
    app.exit(0);
  }
}

if (!(await opensRecoveryInstead())) {
  try {
    await startApp();
  } catch (error) {
    try {
      const { handleBootFailure } = await import("./lib/handle-boot-failure");
      handleBootFailure(error);
    } catch {
      // Electron shows what was thrown in a box of its own.
      noteStartupLine(`${STARTUP_NOTES.failed}${String(error)}`);
      throw error;
    }
  }
}
