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

/** The errors sent since the app opened, by fingerprint: each is sent once. */
const sent = new Set<string>();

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
 * One that went on its own is shown only where `evenIfSent` says that still
 * helps them: something they can do, or would otherwise be caught out by.
 *
 * Keep it to what we did not expect and have to hear of to fix: as bad for
 * the person as a crash, and a bug of ours. A failure we know can happen (a
 * full disk, a folder that is gone) is handled where it happens instead.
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
    ...(await describeProblem({ lead: event, surface: "error" })),
    fingerprint: `error:${event.fingerprint}`,
    kind: "error" as const,
    lastAt: event.lastAt,
    shown,
    title: error.message,
    version: app.getVersion(),
  };
  const isSent =
    sent.has(problem.fingerprint) || (await sendAutomatically(problem));
  if (isSent) {
    sent.add(problem.fingerprint);
  }
  if (shown && (shown.evenIfSent || !isSent)) {
    addPendingProblem({ ...problem, ...(isSent && { sent: true }) });
  }
}
