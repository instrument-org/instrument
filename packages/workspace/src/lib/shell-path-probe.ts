// Depends on nothing, so the main process's entry can read it before anything
// of the app loads.

/**
 * Set on the login shell that reads the person's PATH, and so on everything
 * its rc files start. The app's `bin/node` is the app's own program, so an rc
 * file that runs `node` (nvm's `nvm use` does) starts the whole app; that
 * launch exits at once rather than start a login shell of its own.
 */
export const SHELL_PATH_PROBE_ENV = "INSTRUMENT_SHELL_PATH_PROBE";

/** Whether this process was started from inside that login shell. */
export function startedByShellPathProbe(): boolean {
  return Boolean(process.env[SHELL_PATH_PROBE_ENV]);
}
