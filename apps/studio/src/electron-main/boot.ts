/// <reference types="electron-vite/node" />

// The main process's entry. It loads the app in stages: what has to come
// before `ready`, the first window, then the rest. Whatever this file imports
// statically loads before any of those, so it imports nothing of the app's
// but the launch's clock.
import { app, safeStorage } from "electron";

import { noteReady } from "./lib/launch-clock";

void app.whenReady().then(noteReady);

// Velopack starts the Windows app to run its install and update hooks, which
// end the process; they are answered before anything of the app loads.
if (process.platform === "win32") {
  const { answerVelopackLaunch } = await import("./lib/velopack");
  answerVelopackLaunch();
}

// On a packaged Mac build, the keychain's Safe Storage item is put back from
// a stash a 2.x build's handoff left, before anything of the app loads that
// could read it.
if (process.platform === "darwin" && app.isPackaged) {
  const { checkKeychainAtLaunch } = await import("./lib/keychain-check");
  await checkKeychainAtLaunch();
}

// Awaited at the top level, since Electron holds `ready` until it is done:
// what has to happen before `ready` happens there.
const { gotTheLock, handleBootFailure, showEarlyWindow } =
  await import("./before-ready");

if (gotTheLock) {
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
      if (process.platform === "darwin" && app.isPackaged) {
        safeStorage.isEncryptionAvailable();
      }
      try {
        showEarlyWindow();
      } catch (error) {
        // It comes up with the others instead.
        console.error("Could not show the first window early", error);
      }
      await import("./index");
    })
    .catch(handleBootFailure);
} else {
  // A lock loser has no application state to tear down. Exit synchronously
  // so quit handlers cannot keep it alive long enough to enter primary
  // startup.
  app.exit(0);
}
