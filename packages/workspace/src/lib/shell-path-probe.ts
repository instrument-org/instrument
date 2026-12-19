// Depends on nothing, so the main process's entry can read it before anything
// of the app loads.

/**
 * Set on the login shell that reads the person's PATH, and so on everything
 * its rc files start, to when the read began. The app's `bin/node` is the
 * app's own program, so an rc file that runs `node` (nvm's `nvm use` does)
 * starts the whole app; that launch exits at once rather than start a login
 * shell of its own.
 */
export const SHELL_PATH_PROBE_ENV = "INSTRUMENT_SHELL_PATH_PROBE";

/**
 * How long after a read began a launch carrying its mark counts as started by
 * it: several times the read's timeout. Something an rc file leaves running
 * (a tmux server, an editor daemon) keeps the mark for as long as it lives,
 * and a launch from there later is the person opening the app.
 */
const PROBE_LIFE_MS = 60_000;

/** The mark for a read beginning at `now`. */
export function shellPathProbeEnv(now = Date.now()): Record<string, string> {
  return { [SHELL_PATH_PROBE_ENV]: now.toString() };
}

/** Whether this process was started from inside that login shell, during the read. */
export function startedByShellPathProbe(
  now = Date.now(),
  mark = process.env[SHELL_PATH_PROBE_ENV],
): boolean {
  const began = Number(mark);
  return began > 0 && now >= began && now - began < PROBE_LIFE_MS;
}
