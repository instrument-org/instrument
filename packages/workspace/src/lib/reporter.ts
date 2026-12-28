import { type CaptureExceptionFunction } from "@instrument-org/shared";

import { type ProcessWide } from "./config-of-services";
import { WorkspaceNotStartedError } from "./workspace-not-started-error";

// Where the workspace's errors go in this process: one function, installed
// once by what starts the process (the host's boot, an eval, a script, the
// bash worker, the test setup), as a logger is. It is ambient rather than
// handed to each caller because it is called from deep inside many files.
let installed: undefined | CaptureExceptionFunction;

/**
 * Makes `capture` where this process's reports go. Answers a function that
 * puts back the one installed before, for a test that installs its own.
 */
export function installReporter(capture: CaptureExceptionFunction): () => void {
  const before = installed;
  installed = capture;
  return () => {
    installed = before;
  };
}

/** True once a reporter is installed. */
export function hasReporter(): boolean {
  return installed !== undefined;
}

/**
 * Reports an error to this process's reporter, with what the caller knows
 * of it (`CaptureContext`), the arguments passed as given. Throws where none
 * is installed, as a process that never set the workspace up has nowhere to
 * report to.
 */
export const report: CaptureExceptionFunction = (...args) => {
  if (!installed) {
    throw new Error("No reporter is installed in this process");
  }
  installed(...args);
};

type Unseen = Pick<ProcessWide, "reportUnseenError">;

let installedUnseen: undefined | Unseen;

/**
 * Installs where this process tells of an error as bad as a crash that the
 * person has no sign of. Answers a function that puts back the one installed
 * before, for a test that installs its own.
 */
export function installUnseenReporter(processWide: Unseen): () => void {
  const before = installedUnseen;
  installedUnseen = processWide;
  return () => {
    installedUnseen = before;
  };
}

/**
 * Tells of an error as bad as a crash that the person has no sign of
 * (`WorkspaceConfig.reportUnseenError`), and does nothing where the process
 * has no one to tell. Throws before one is installed.
 */
export function reportUnseenError(
  ...args: Parameters<NonNullable<Unseen["reportUnseenError"]>>
): void {
  if (!installedUnseen) {
    throw new WorkspaceNotStartedError();
  }
  installedUnseen.reportUnseenError?.(...args);
}
