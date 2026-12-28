import { type PersonChoice } from "../types";
import { type PreferenceReads } from "./settings/preference-reads";
import { WorkspaceNotStartedError } from "./workspace-not-started-error";

let installed: Pick<PreferenceReads, "mayKeepHistory"> | undefined;

/**
 * Installs where this process reads whether the person keeps a history, for
 * the action log and the log of AI requests. Answers a function that puts
 * back the one installed before, for a test that installs its own.
 */
export function installMayKeepHistory(
  preferences: Pick<PreferenceReads, "mayKeepHistory">,
): () => void {
  const before = installed;
  installed = preferences;
  return () => {
    installed = before;
  };
}

/**
 * Whether the person keeps a history as it stands now, undefined where
 * nothing says. Throws before it is installed.
 */
export function mayKeepHistory(): PersonChoice | undefined {
  if (!installed) {
    throw new WorkspaceNotStartedError();
  }
  return installed.mayKeepHistory?.();
}
