import { app } from "electron";
import type { AppUpdaterHandle } from "./create-app-updater";

import {
  approveQuitQuietly,
  isQuitApproved,
  requestQuitApproval,
} from "./quit";
import {
  readAutomaticRestart,
  recordInstallAttempt,
} from "../stores/machine/state";
import { IDLE_RESTART } from "./idle-restart-policy";
import { startAgainWithShell } from "./restart-shell";
import { deferInstallOnQuit } from "./update";

/**
 * The exit code that asks `scripts/dev-supervisor.ts` to start electron-vite
 * again. A dev build cannot use `app.relaunch()`: electron-vite exits when its
 * Electron child does, taking the renderer dev server with it, so a relaunched
 * child would load a URL nothing serves. Kept in step with the supervisor.
 */
const DEV_RELAUNCH_EXIT_CODE = 75;

let exitCode = 0;

let restartUpdater:
  | Pick<
      AppUpdaterHandle,
      "installsUnattended" | "quitAndInstall" | "readiness"
    >
  | undefined;

/**
 * The updater a restart installs a staged update through. Without it, the
 * restart's quit would hand the update to the installer (Squirrel.Mac,
 * Velopack) while the old version starts again beside it.
 */
export function setRestartUpdater(updater: typeof restartUpdater) {
  restartUpdater = updater;
}

/**
 * Quit by installing the staged update, which brings the app back on the new
 * version. False, having changed nothing, when there is none to install
 * unattended or the install did not start; the caller then restarts as usual.
 */
async function restartIntoStagedUpdate(
  confirm: (version: string) => boolean,
): Promise<boolean> {
  if (
    !restartUpdater?.installsUnattended ||
    restartUpdater.readiness().type !== "ready"
  ) {
    return false;
  }
  const outcome = await restartUpdater
    .quitAndInstall({
      confirm: async (version) => confirm(version),
      type: "automatic",
    })
    .catch(() => undefined);
  return outcome?.type === "installing";
}

/**
 * Install the staged update now, for a moment with nothing running to ask
 * about; before boot starts the quit it reads as approved already. False,
 * having changed nothing, when the install did not start.
 */
function installStagedUpdateNow(): Promise<boolean> {
  return restartIntoStagedUpdate(
    () => approveQuitQuietly() || isQuitApproved(),
  );
}

/**
 * Install the staged update while setup's folder step is up, where no
 * workspace is open. A version gets the tries an automatic restart gets,
 * counted with them across launches, so an install that brings the old
 * version back is not started again on every launch.
 */
export function installStagedUpdateAtFolderStep(): Promise<boolean> {
  return restartIntoStagedUpdate((version) => {
    if (
      readAutomaticRestart(version).attempts >= IDLE_RESTART.maxAttempts ||
      !(approveQuitQuietly() || isQuitApproved())
    ) {
      return false;
    }
    recordInstallAttempt(version);
    return true;
  });
}

/**
 * Whether this run can bring itself back after quitting: every packaged
 * build, and a dev build only under the supervisor, not one a debugger's
 * launch config started by running electron-vite directly.
 */
export function canRelaunch(): boolean {
  return app.isPackaged || process.env.INSTRUMENT_DEV_SUPERVISOR === "1";
}

/** What the quit teardown passes to `app.exit` once it has finished. */
export function quitExitCode(): number {
  return exitCode;
}

/**
 * Quit through the usual teardown and come back up. Asks about running agents
 * first, exactly as closing the window does; `beforeRestart` runs only once
 * that is approved, so a declined prompt changes nothing.
 */
export async function relaunchApp({
  beforeRestart,
}: {
  beforeRestart: () => void;
}): Promise<"canceled" | "relaunching"> {
  if (!(await requestQuitApproval())) {
    return "canceled";
  }
  beforeRestart();
  // The quit is approved already, so the install needs no approval of its own.
  if (await restartIntoStagedUpdate(() => true)) {
    return "relaunching";
  }
  startAgainAfterQuit();
  app.quit();
  return "relaunching";
}

/**
 * Have the quit that follows come back up, for a caller that has approved
 * the quit itself.
 */
export function startAgainAfterQuit() {
  if (app.isPackaged) {
    startAgainOnExit();
  } else {
    exitCode = DEV_RELAUNCH_EXIT_CODE;
  }
}

/**
 * Exit and come back up at once, for a window shown before anything opened
 * (`workspace-refusal.ts`): there is nothing running to ask about or tear
 * down. Answers false, having done nothing, for a run that cannot bring
 * itself back. A staged update is installed on the way, as `relaunchApp` does.
 */
export async function restartNow(): Promise<boolean> {
  if (!canRelaunch()) {
    return false;
  }
  if (await installStagedUpdateNow()) {
    return true;
  }
  if (app.isPackaged) {
    startAgainOnExit();
    app.exit(0);
  } else {
    app.exit(DEV_RELAUNCH_EXIT_CODE);
  }
  return true;
}

/**
 * Start the app again, with the arguments it was started with, once this
 * process has exited: `app.relaunch()` outside Linux, and on Linux a shell of
 * its own (`startAgainWithShell` says why).
 */
function startAgainOnExit() {
  if (process.platform !== "linux") {
    app.relaunch();
    return;
  }
  // The AppImage install on quit removes the image and may move the update
  // to a versioned name, which would leave the restart nothing to start, so
  // a staged update waits for a later quit.
  if (process.env.APPIMAGE) {
    deferInstallOnQuit();
  }
  startAgainWithShell();
}
