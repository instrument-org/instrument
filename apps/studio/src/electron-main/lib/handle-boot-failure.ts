import { APP_NAME } from "@instrument-org/shared";
import { app, dialog } from "electron";

import { captureServerException } from "./capture-server-exception";
import { describeError } from "./describe-error";
import { startAgainOnceExited } from "./start-again";
import { nextLaunchOpensRecovery, STARTUP_NOTES } from "./startup-history";
import { noteStartupLine, pastLaunches } from "./startup-stages";

/**
 * A boot that cannot finish must end the process, visibly. The bootstrap
 * promise has no other consumer: left unhandled, its rejection is suppressed
 * by the crash diagnostics' unhandledRejection handler and the app keeps
 * running with no window -- unreachable outside macOS, and holding the
 * single-instance lock so every relaunch is a no-op. So record the failure
 * and start again as the recovery window, which reads it from the startup
 * log. Where that can't be, an error box says what failed: `showErrorBox`
 * blocks until dismissed, so the person has seen it when the app exits.
 *
 * The exit code is the one that keeps an update already downloaded from
 * being installed on the way out, under the launch that follows.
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
    // What keeps its record may be what failed.
  }
  if (!startAgainAsRecovery()) {
    dialog.showErrorBox(`${APP_NAME} could not start`, detail);
  }
  app.exit(1);
}

/** Answers whether the launch after this one is on its way to open the recovery window. */
function startAgainAsRecovery(): boolean {
  try {
    const { context, launches } = pastLaunches(app);
    // A development run can't start itself again.
    if (!app.isPackaged || !nextLaunchOpensRecovery(launches, context)) {
      return false;
    }
    startAgainOnceExited();
    return true;
  } catch {
    return false;
  }
}
