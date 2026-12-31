import { type SessionMessageDataPart } from "../schemas/session/message-data-part";

/**
 * How a command the agent asked to run as an administrator ended, read once
 * from the person's answer and its run, so the chat, the agent's note and
 * the chat's Markdown all say the same thing.
 */
export type AdminOutcome =
  /** The person ran it themselves, outside the app. */
  | { is: "by-hand" }
  /** The person chose to try without an administrator: nothing ran. */
  | { is: "without-admin" }
  /** The person said no, or canceled the system's prompt: nothing ran. */
  | { is: "not-allowed" }
  | { exitCode: number; is: "ran"; output: string }
  /** The system could not run it. */
  | { is: "failed"; message: string }
  /** The app closed while it waited on the system: it may have run. */
  | { is: "unknown" };

/** How the admin command a `permissionAnswer` of kind `admin` answers ended. */
export function adminOutcome(
  data: SessionMessageDataPart.PermissionAnswerDataPart,
): AdminOutcome {
  const { run } = data;
  if (data.answer === "ran-by-hand") {
    return { is: "by-hand" };
  }
  if (data.answer === "without-admin") {
    return { is: "without-admin" };
  }
  if (data.answer === "declined" || run?.is === "canceled") {
    return { is: "not-allowed" };
  }
  switch (run?.is) {
    case "ran": {
      return { exitCode: run.exitCode, is: "ran", output: run.output };
    }
    case "failed": {
      return { is: "failed", message: run.message };
    }
    case undefined:
    case "unknown": {
      return { is: "unknown" };
    }
  }
}
