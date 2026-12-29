/// <reference types="electron-vite/node" />

// What the main process does before Electron is ready, which `boot.ts` awaits:
// the environment and userData, the crash diagnostics, the single-instance
// lock, the system proxy under main's `fetch`, the schemes the windows load
// from, and catching what the launch is
// handed. Then, from what this has loaded, the first window comes up
// (`windows/early-window.ts`) before the rest of main (`index.ts`) loads.
import "@/electron-main/thread-pool"; // Before anything starts the pool
import "@/electron-main/setup-environment"; // This must be imported next
import { is } from "@electron-toolkit/utils";
import {
  APP_PROTOCOL,
  WINDOWS_APP_USER_MODEL_ID,
} from "@instrument-org/shared";
import {
  runtimeLayout,
  startLoginShellPath,
} from "@instrument-org/workspace/launch";
import { app, Notification, protocol } from "electron";
import path from "node:path";

import { logger } from "./lib/electron-logger";
import { catchHandOvers } from "./lib/launch-hand-overs";
import { quitsWithLastWindow } from "./lib/quit";
import { registerCrashDiagnostics } from "./lib/register-crash-diagnostics";
import { getRuntimeDir } from "./lib/runtime-dir";
import { clearLeftoverLockfile } from "./lib/single-instance-lockfile";
import { noteStage } from "./lib/startup-stages";
import { installSystemProxy } from "./lib/system-proxy";

export { handleBootFailure } from "./lib/handle-boot-failure";
export { noteLostLock } from "./lib/single-instance-lockfile";
export { opensAsUsual, showEarlyWindow } from "./windows/early-window";
export { forkHostEarly } from "./lib/workspace-host-fork";

/** What was in the lock's place before this launch asked for it (`single-instance-lockfile.ts`). */
noteStage("take-lock");

export const lockfile = is.dev
  ? "none"
  : clearLeftoverLockfile(app.getPath("userData"));

/**
 * Whether this process runs the app. Dev skips the single-instance lock so
 * multiple worktrees can boot side by side. Packaged builds keep it so second
 * launches (deep links) forward to the running instance.
 */
export const gotTheLock = is.dev || app.requestSingleInstanceLock();

if (gotTheLock) {
  if (lockfile === "cleared") {
    logger.info("Single-instance lock: cleared a leftover lockfile first");
  }

  // An app started from the Dock or a desktop entry has the session's bare
  // PATH, and the agent's commands need the person's programs. The PATH
  // programs run with is set now, the runtime `bin/` first and the PATH saved
  // from the last read behind it, and main's own PATH is left alone. The
  // login shell's is read in the background, started as early as the lock
  // allows so it has the rest of the boot to finish, and the agent's shell
  // and local app servers wait for it before their first spawn. After the
  // lock, so a second launch, which only hands its arguments to the first,
  // starts no shell. Windows, whose GUI apps get the user's PATH, reads no
  // shell.
  startLoginShellPath({
    appBinDir: runtimeLayout(getRuntimeDir()).bin,
    cacheFile: path.join(app.getPath("userData"), "login-shell-path.json"),
    log: (message) => {
      logger.info(message);
    },
  });

  noteStage("prepare-before-ready");

  // Before anything in main fetches, so every call follows the system proxy.
  installSystemProxy();

  protocol.registerSchemesAsPrivileged([
    {
      privileges: {
        // The built renderer is served from this scheme (`app-protocol.ts`),
        // and Chromium keeps V8's compiled code for a custom scheme's scripts
        // only when it opts in. Development loads from the dev server.
        codeCache: true,
        // The renderer's origin is one host of this scheme, so the document
        // viewers fetching their WASM from another is a cross-origin request.
        // Chromium rejects those for custom schemes unless the scheme itself
        // opts in, regardless of the response's CORS headers.
        corsEnabled: true,
        secure: true,
        standard: true,
        supportFetchAPI: true,
      },
      scheme: APP_PROTOCOL,
    },
    {
      // The browser extensions' action icons, which the window draws over
      // this scheme (`browser-view/extensions.ts`). The one call to this
      // method names every scheme, so the library's own registration of it
      // is repeated here.
      privileges: { bypassCSP: true, secure: true },
      scheme: "crx",
    },
  ]);

  // Windows attributes toasts and taskbar buttons by the process's
  // AppUserModelID, and shows a toast only for one a Start menu shortcut
  // carries. The installer stamps the build's appId on its shortcuts, each
  // preview's its own, so the running app takes the same, before its first
  // window.
  if (process.platform === "win32" && app.isPackaged) {
    app.setAppUserModelId(WINDOWS_APP_USER_MODEL_ID);
    // Clicking a notification left by an earlier run starts the app with
    // `-Embedding`, and Windows ends the app two minutes later unless it has
    // registered to be told about the click. Electron registers when it first
    // needs notifications, which asking whether they are supported makes it
    // do. A little after `ready`, to stay out of the first window's way.
    if (process.argv.some((arg) => /^[-/]embedding$/i.test(arg))) {
      void app.whenReady().then(() => {
        setTimeout(() => {
          Notification.isSupported();
        }, 5000);
      });
    }
  }

  noteStage("register-crash-diagnostics");
  registerCrashDiagnostics(app);

  catchHandOvers();

  // Closing the last window quits outside macOS unless the tray icon is up,
  // and the window's own close handler has already asked about running
  // work. On macOS the app stays with its work going, in the Dock or behind
  // its menu bar icon, and a quit asks. Listened for before the
  // first window is up, which Electron would otherwise quit with on close.
  app.on("window-all-closed", () => {
    if (quitsWithLastWindow()) {
      app.quit();
    }
  });
}
