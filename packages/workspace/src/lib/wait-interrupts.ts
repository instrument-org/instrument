import { type StoreId } from "../schemas/store-id";

/**
 * Waits a session's agent is sitting in, so a message that arrives for it can
 * end them. A steer is heard at the agent's next step, and a step that is a
 * ten-minute `fg` puts the message ten minutes away; the wait is not work, so
 * ending it early loses nothing and delivers the message now. A foreground
 * `bash` command is work, so it gets `MESSAGE_GRACE_MS` to finish first; one
 * still going then moves to the background and keeps running, and only the
 * call waiting on it ends.
 *
 * Process-local, like the background process registry the waits belong to.
 */
const waitsBySession = new Map<StoreId.Session, Set<AbortController>>();

/**
 * How long a foreground command goes on once a message arrives for its
 * session, before it moves to the background for the message to be read. Most
 * commands end within it, and the message is then heard at the next step.
 */
export const MESSAGE_GRACE_MS: number = 10_000;

/**
 * The least a bash call waits for its command, whatever `yieldMs` asks: most
 * commands a shorter wait sent to the background ended within it, and going
 * back for one can cost a step. A trailing `&` asks for the background at
 * once and does not wait.
 */
export const MIN_YIELD_MS: number = 10_000;

/**
 * Who wrote the message that ended a wait, carried as the signal's `reason`:
 * the person typing into the chat, or anything else (the chat writing to its
 * task, a task's finish waking the chat).
 */
export type WaitInterrupt = { from: "other" | "user" };

/**
 * A signal that fires, with a `WaitInterrupt` as its reason, when a message
 * arrives for the session; release when the wait ends. A wait that starts
 * inside one a message has already ended (an `fg` in a command still starting
 * when the message came) is ended from the start.
 */
export function interruptibleWait(sessionId: StoreId.Session): {
  [Symbol.dispose]: () => void;
  release: () => void;
  signal: AbortSignal;
} {
  const controller = new AbortController();
  const waits = waitsBySession.get(sessionId) ?? new Set();
  const ended = [...waits].find((wait) => wait.signal.aborted);
  if (ended) {
    controller.abort(ended.signal.reason);
  }
  waits.add(controller);
  waitsBySession.set(sessionId, waits);
  const release = () => {
    waits.delete(controller);
    if (waits.size === 0) {
      waitsBySession.delete(sessionId);
    }
  };
  return { [Symbol.dispose]: release, release, signal: controller.signal };
}

/** Ends every wait the session's agent is in; called when a message arrives for it. */
export function interruptWaits(
  sessionId: StoreId.Session,
  interrupt: WaitInterrupt,
): void {
  const waits = waitsBySession.get(sessionId);
  if (!waits) {
    return;
  }
  for (const controller of waits) {
    controller.abort(interrupt);
  }
}

/** Whether the person typed the message that ended a wait. */
export function interruptedByUser(signal: AbortSignal): boolean {
  const reason: unknown = signal.reason;
  return (
    typeof reason === "object" &&
    reason !== null &&
    "from" in reason &&
    reason.from === "user"
  );
}
