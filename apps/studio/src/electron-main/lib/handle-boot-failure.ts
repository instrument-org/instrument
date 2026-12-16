import { APP_NAME } from "@instrument-org/shared";
import { app, BrowserWindow, dialog } from "electron";

import { captureServerException } from "./capture-server-exception";
import { describeError } from "./describe-error";
import { diagnosticsDirOf } from "./diagnostics-dir";
import {
  isRunning,
  launchesToReport,
  readPastLaunches,
  reasonAfterFailing,
  STARTUP_NOTES,
} from "./startup-history";
import { noteStage, noteStartupLine, pastLaunches } from "./startup-stages";

/**
 * A boot that cannot finish must end the process, visibly. The bootstrap
 * promise has no other consumer: left unhandled, its rejection is suppressed
 * by the crash diagnostics' unhandledRejection handler and the app keeps
 * running with no window -- unreachable outside macOS, and holding the
 * single-instance lock so every relaunch is a no-op. So record the failure
 * and show the recovery window over it, whose every way out ends the process.
 * When that can't open, an error box says what failed and the app exits:
 * `showErrorBox` blocks until dismissed, so the person has seen it by then.
 */
export function handleBootFailure(error: unknown): void {
  const { message } = describeError(error);
  const cause = error instanceof Error ? error.cause : undefined;
  const detail =
    cause === undefined
      ? message
      : `${message}: ${describeError(cause).message}`;
  // On one line, as the log is read.
  noteStartupLine(
    `${STARTUP_NOTES.failed}${detail.replaceAll(/\s*\n\s*/g, " ")}`,
  );
  try {
    captureServerException(error);
  } catch {
    // What keeps its record may be what failed; the window still opens.
  }

  void showRecoveryWindow().catch((windowError: unknown) => {
    console.error("The recovery window didn't open", windowError);
    dialog.showErrorBox(`${APP_NAME} could not start`, detail);
    app.exit(1);
  });
}

async function showRecoveryWindow() {
  const { context, launches } = pastLaunches(app);
  const reason = reasonAfterFailing(launches, context);
  // This launch is the newest of the ones that failed.
  const failed = launchesToReport(readPastLaunches(diagnosticsDirOf(app)), {
    ...context,
    isAlive: (pid) => pid !== process.pid && isRunning(pid),
    launchId: undefined,
  });
  noteStage("open-recovery-window");
  await app.whenReady();
  const unfinished = BrowserWindow.getAllWindows();
  const { openRecoveryWindow } = await import("../windows/recovery-window");
  const { comeForward } = await openRecoveryWindow({
    launches: failed,
    reason,
  });
  // The app's own first window may be up with nothing behind it.
  for (const window of unfinished) {
    if (!window.isDestroyed()) {
      window.hide();
    }
  }
  app.on("activate", comeForward);
  app.on("second-instance", comeForward);
}
