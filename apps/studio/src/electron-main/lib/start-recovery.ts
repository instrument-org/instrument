import {
  APP_PROTOCOL,
  WINDOWS_APP_USER_MODEL_ID,
} from "@instrument-org/shared";
import { app } from "electron";
import fs from "node:fs";
import path from "node:path";

import { MACHINE_PREFERENCES_NAME } from "../stores/machine/names";
import { filesInArgv } from "./files-in-argv";
import { startAgainWithShell } from "./restart-shell";
import {
  launchesToReport,
  type LaunchContext,
  type PastLaunch,
  type RecoveryReason,
  STARTUP_NOTES,
} from "./startup-history";
import { noteStage, noteStartupLine } from "./startup-stages";

/** How long the window may take to come up before the app is tried in its place. */
const OPEN_TIMEOUT_MS = 15_000;

/**
 * Makes this launch the recovery window's, before Electron is ready. The
 * process gets a folder of its own for everything Chromium keeps, so it
 * neither touches the data the app stops on nor takes the app's
 * single-instance lock, and it reads no keychain. Throws with everything put
 * back when it can't, for the launch to go on as usual.
 */
export function startRecovery({
  context,
  launches,
  reason,
}: {
  context: LaunchContext;
  launches: readonly PastLaunch[];
  reason: RecoveryReason;
}) {
  // First, so that the launch after this one is the app's own however this
  // one ends.
  noteStage("open-recovery-window");
  const userData = app.getPath("userData");
  const sessionData = app.getPath("sessionData");
  const folder = path.join(userData, "Recovery");
  let isFirst: boolean;
  try {
    fs.mkdirSync(folder, { recursive: true });
    copyUpdateChoices(userData, folder);
    app.setPath("userData", folder);
    app.setPath("sessionData", folder);
    // The graphics driver may be what stops the app, and one small window
    // draws as well without it.
    app.disableHardwareAcceleration();
    if (process.platform === "darwin") {
      app.commandLine.appendSwitch("use-mock-keychain");
    }
    if (process.platform === "linux") {
      app.commandLine.appendSwitch("password-store", "basic");
    }
    if (process.platform === "win32" && app.isPackaged) {
      app.setAppUserModelId(WINDOWS_APP_USER_MODEL_ID);
    }
    isFirst = app.requestSingleInstanceLock();
  } catch (error) {
    app.setPath("userData", userData);
    app.setPath("sessionData", sessionData);
    throw error;
  }
  if (!isFirst) {
    noteStartupLine(STARTUP_NOTES.handedOver);
    app.exit(0);
    return;
  }

  // What the app was asked to open meanwhile, for Try again to open.
  let handedOver: string[] = [];
  let window: { comeForward: () => void } | undefined;
  const comeForward = () => {
    window?.comeForward();
  };
  app.on("second-instance", (_event, argv) => {
    const asked = [
      ...argv.filter((arg) => arg.startsWith(`${APP_PROTOCOL}://`)),
      ...filesInArgv(argv, { defaultApp: process.defaultApp }),
    ];
    handedOver = asked.length > 0 ? asked : handedOver;
    comeForward();
  });
  app.on("open-url", (event, url) => {
    event.preventDefault();
    handedOver = [url];
    comeForward();
  });
  app.on("open-file", (event, file) => {
    event.preventDefault();
    handedOver = [file];
    comeForward();
  });
  app.on("activate", comeForward);

  // The launch after a recovery window is always the app's own, so a window
  // that can't come up never stands in its way.
  const openTheApp = (why: unknown) => {
    noteStartupLine(
      `recovery window didn't open: ${why instanceof Error ? why.message : String(why)}`,
    );
    if (process.platform === "linux") {
      startAgainWithShell();
    } else {
      app.relaunch();
    }
    app.exit(0);
  };
  const timeout = setTimeout(() => {
    openTheApp("it took too long");
  }, OPEN_TIMEOUT_MS);
  void app
    .whenReady()
    .then(async () => {
      const { openRecoveryWindow } = await import("../windows/recovery-window");
      window = await openRecoveryWindow({
        handedOver: () => handedOver,
        launches: launchesToReport(launches, context),
        reason,
      });
      clearTimeout(timeout);
    })
    .catch((error: unknown) => {
      clearTimeout(timeout);
      openTheApp(error);
    });
}

/** Copies in the machine preferences, which name the release channel the updater reads. */
function copyUpdateChoices(userData: string, folder: string) {
  const name = `${MACHINE_PREFERENCES_NAME}.json`;
  try {
    // oxlint-disable-next-line studio/no-sync-content-read, studio/no-sync-write -- one small file on local disk, before Electron is ready
    fs.copyFileSync(path.join(userData, name), path.join(folder, name));
  } catch {
    // None yet, or one that can't be read: the updater takes its defaults.
  }
}
