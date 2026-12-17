/// <reference types="electron-vite/node" />

// The main process's entry. It loads the app in stages: what has to come
// before `ready`, the first window, then the rest. Whatever this file imports
// statically loads before any of those, so it imports nothing of the app's
// but the launch's clock, where its data goes and the crash capture.
import { app, safeStorage } from "electron";

import { noteReady } from "./lib/launch-clock";
import {
  closeStartupStages,
  noteStage,
  noteStartupLine,
  startCrashCapture,
} from "./lib/startup-stages";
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
  gotTheLock,
  handleBootFailure,
  lockfile,
  noteLostLock,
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
        await guideKeychainPrompt({
          readKeychain: () => safeStorage.isEncryptionAvailable(),
          stillAsks: async () =>
            (
              await import("./lib/keychain-check").then(
                ({ checkKeychainAtLaunch }) => checkKeychainAtLaunch(),
              )
            )?.item === "asks",
        });
      } else if (process.platform === "darwin" && app.isPackaged) {
        safeStorage.isEncryptionAvailable();
      }
      noteStage("show-first-window");
      try {
        showEarlyWindow();
      } catch (error) {
        // It comes up with the others instead.
        console.error("Could not show the first window early", error);
      }
      noteStage("load-rest-of-main");
      await import("./index");
      closeStartupStages();
      // What the helper found about why the keychain asked, for the main
      // log a problem report sends.
      if (keychain?.item === "asks") {
        console.warn(`Keychain check at launch: item asks\n${keychain.output}`);
      }
      // The store Chromium settled on, which names one even where it could
      // not be reached, and whether it gave a key.
      if (process.platform === "linux") {
        const backend = safeStorage.getSelectedStorageBackend();
        if (safeStorage.isEncryptionAvailable()) {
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
  noteStartupLine("lock held elsewhere, so this launch exits");
  app.exit(0);
}
