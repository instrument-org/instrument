import ms from "ms";

// How long stopping an agent waits, at each step, for what will not stop on
// its own. Kept apart from the machines, so the app can read them without
// loading the agent.

/**
 * How long an aborted request has to return before the turn goes on without
 * it. The model stream itself ends the moment its abort fires, and what the
 * request does after that (writing the reply as it was cut off, reading its
 * parts back) is disk work that takes milliseconds, so a request reaches this
 * only when something it awaits ignores the abort: a model lookup on the
 * network, a write stuck behind a slow disk. Seconds rather than a fraction
 * of one, so a slow disk still gets its writes in before the turn's end reads
 * them, and few enough that a stop never looks stuck.
 */
export const REQUEST_ABORT_BACKSTOP_MS = 3000;

/**
 * How long a stop waits for the agent to wind down on its own before it is
 * stopped outright, from the first stop. A request that ignores its abort
 * holds the agent for `REQUEST_ABORT_BACKSTOP_MS`, and the turn still has
 * its finish to run after that (`onFinish`, the sweep of calls left open,
 * its writes landing), which takes well under a second on a working disk, so
 * the margin is the second it gets plus one for a disk that is slow.
 */
export const STOP_FAILSAFE_MS = REQUEST_ABORT_BACKSTOP_MS + 2000;

/**
 * How long a quit gives its agents to stop: past the failsafe that tears
 * down one that will not, with room for the cut-off turn it then writes.
 */
export const STOP_AGENTS_FOR_QUIT_MS = STOP_FAILSAFE_MS + ms("1 second");
