import { type PendingProblem } from "@/shared/problem-reports";
import { type CaptureContext } from "@instrument-org/shared";
import { app } from "electron";

import {
  buildMainExceptionEvent,
  recordExceptionEvent,
} from "./capture-server-exception";
import {
  addPendingProblem,
  describeProblem,
  sendAutomatically,
} from "./problem-reports";

/**
 * Captures an error that did real harm the person has no sign of, such as a
 * wrong answer or work not saved. A capture alone stays on the computer, so
 * nobody would hear of it. It is sent at once where the person has error
 * reports sent automatically. Otherwise, or when it could not go, it waits in
 * Help like a crash, with Help's dot, for them to send or dismiss.
 *
 * `shown` is what Help says of it, in the person's terms: what went wrong for
 * them, and what to do about it. It can name a chat, and is never sent.
 * Without it Help says nothing, for an error that cost the person nothing.
 *
 * Keep it to errors as bad as a crash: each lights the dot a crash does.
 */
export async function reportUnseenError(
  error: Error,
  {
    context,
    shown,
  }: { context?: CaptureContext; shown?: PendingProblem["shown"] },
) {
  const event = buildMainExceptionEvent(error, context);
  recordExceptionEvent(event);
  const problem = {
    ...describeProblem({ lead: event, surface: "error" }),
    fingerprint: `error:${event.fingerprint}`,
    kind: "error" as const,
    lastAt: event.lastAt,
    shown,
    title: error.message,
    version: app.getVersion(),
  };
  if (!(await sendAutomatically(problem)) && shown) {
    addPendingProblem(problem);
  }
}
