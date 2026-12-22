import ms from "ms";

// How long stopping the background processes waits, kept apart from them so
// the app can bound its quit without loading the shell.

/**
 * How long a kill waits for the child to actually exit before settling the record
 * regardless. Longer than execa's own SIGTERM-to-SIGKILL escalation so the normal
 * case reports a real exit.
 */
export const TERMINATION_GRACE_MS = ms("6 seconds");

/**
 * The longest `killAllBackgroundProcesses` can take, for whoever is bounding a
 * shutdown around it. Every record's stop races the same grace concurrently, so
 * the whole teardown is one grace period however many processes are running.
 *
 * Exported so the quit deadline is derived rather than guessed: the two were
 * separately chosen numbers a second apart, which meant raising the grace here
 * would silently push the kill past a deadline set somewhere else.
 *
 * @alias
 */
export const BACKGROUND_PROCESS_TEARDOWN_MS = TERMINATION_GRACE_MS;
