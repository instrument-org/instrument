import { type PersonChoice } from "../../types";
import { type ProcessWide } from "../config-of-services";
import { WorkspaceNotStartedError } from "../workspace-not-started-error";

let installed: Pick<ProcessWide, "programsWithoutSandbox"> | undefined;

/**
 * Installs where this process reads whether the person lets programs run
 * where no sandbox holds them: the host's own as its workspace starts, and
 * in the bash worker the answer each command brings. Answers a function that
 * puts back the one installed before, for a test that installs its own.
 */
export function installProgramsWithoutSandbox(
  processWide: Pick<ProcessWide, "programsWithoutSandbox">,
): () => void {
  const before = installed;
  installed = processWide;
  return () => {
    installed = before;
  };
}

/**
 * Whether the person lets programs run where no sandbox holds them as it
 * stands now, undefined where nothing says. Throws before it is installed.
 */
export function programsWithoutSandbox(): PersonChoice | undefined {
  if (!installed) {
    throw new WorkspaceNotStartedError();
  }
  return installed.programsWithoutSandbox?.();
}
