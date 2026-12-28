import {
  type CaptureContext,
  type CaptureExceptionFunction,
} from "@instrument-org/shared";

import { type ChatId } from "../schemas/chat-id";
import { WorkspaceNotStartedError } from "./workspace-not-started-error";

/**
 * Told of an error as bad as a crash that the person has no sign of.
 * `shown` is what the app says of it to them, which can name a chat and is
 * never sent; without it they are told nothing. It says nothing of a
 * report, which the app adds. `evenIfSent` is for what helps them where
 * the report goes on its own; the rest is then left unsaid.
 */
export type ReportUnseenError = (
  error: unknown,
  about: {
    context?: CaptureContext;
    shown?: {
      body: string;
      chatId?: ChatId;
      chatTitle?: string;
      evenIfSent?: boolean;
      title: string;
    };
  },
) => void;

// Where the workspace's errors go in this process, installed once by what
// starts the process (the host's boot, an eval, a script, the bash worker, the
// test setup), as a logger is. It is ambient rather than handed to each caller
// because it is called from deep inside many files.
let installed:
  | undefined
  | { capture: CaptureExceptionFunction; unseen?: ReportUnseenError };

/**
 * Makes `capture` where this process's reports go, and `unseen` who hears of
 * an error the person has no sign of, where there is anyone to tell. Answers
 * a function that puts back what was installed before, for a test that
 * installs its own.
 */
export function installReporter(
  capture: CaptureExceptionFunction,
  unseen?: ReportUnseenError,
): () => void {
  const before = installed;
  installed = { capture, unseen };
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
  installed.capture(...args);
};

/**
 * Tells of an error as bad as a crash that the person has no sign of, and
 * does nothing where this process has no one to tell. Throws before
 * {@link installReporter}.
 */
export const reportUnseenError: ReportUnseenError = (...args) => {
  if (!installed) {
    throw new WorkspaceNotStartedError();
  }
  installed.unseen?.(...args);
};
