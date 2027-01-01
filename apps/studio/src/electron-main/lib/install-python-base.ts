import { logger } from "./electron-logger";
import { hostClient, isWorkspaceNotStarted } from "./workspace-host-client";
import { onHostStarted } from "./workspace-host-runs";

/**
 * Installs the base Python packages in the started run of the workspace's
 * host process, in the background, so the first chart or spreadsheet a
 * chat makes finds them already there, and again in each run that starts
 * after, which may have been left half done. Until it lands, `python` has
 * what `pip` installed; offline, the next chat's first Python use tries
 * again. An install a run's end cut short is the next run's to finish, so
 * it is no failure. Resolves once the first run's is over, either way.
 */
export function installPythonBaseInEachRun(): Promise<void> {
  const install = () =>
    hostClient()
      .internal.control.start.ensurePythonBase()
      .then((failure) => {
        if (failure) {
          logger.warn("Could not install the base Python packages", failure);
        }
      })
      .catch((error: unknown) => {
        if (!isWorkspaceNotStarted(error)) {
          logger.warn("Could not install the base Python packages", error);
        }
      });
  const first = install();
  onHostStarted(() => {
    void install();
  });
  return first;
}
