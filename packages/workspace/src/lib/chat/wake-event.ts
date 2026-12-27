import {
  isInterruptedByClosing,
  isInterruptedByRestart,
} from "../../constants";
import { type SessionMessage } from "../../schemas/session/message";
import { SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { type Stopper } from "../../schemas/stop-notice";
import { isToolPart } from "../is-tool-part";
import { type TranscriptPart } from "../transcript/transcript-message";

type TaskEvent = SessionMessageDataPart.TaskEventDataPart["events"][number];

/**
 * Whether an event about a task takes the place of one already waiting out
 * the debounce for it. The end of a turn is the news, so a note that the task
 * is still at work never covers one saying it finished: that note was
 * composed before the finish and is stale by the time it arrives.
 */
export function replacesPendingEvent(
  waiting: TaskEvent | undefined,
  incoming: TaskEvent,
): boolean {
  return (
    waiting === undefined ||
    waiting.status === "overdue" ||
    incoming.status !== "overdue"
  );
}

/** A session's message or a transcript's, as far as telling a note reads it. */
interface NoteLike {
  parts: readonly (SessionMessagePart.Type | TranscriptPart)[];
  role: SessionMessage.WithParts["role"];
}

interface ReplyLike extends NoteLike {
  metadata: Pick<
    SessionMessage.Assistant["metadata"],
    "createdAt" | "error" | "finishedAt"
  >;
}

/**
 * Whether a message is a note naming tasks a stop ended without waking the
 * chat: the app's quit cut them off, or the user stopped them. It starts no
 * turn, and reaches the chat's agent with its next one, after relaunch or
 * with the user's next message.
 */
export function isStopNote(message: NoteLike): boolean {
  return namesOnlyTasksStoppedBy(message, ["app", "person"]);
}

/**
 * Whether a message is a note of tasks that finished while others in their
 * box work on, of one that ended on a folder card, or of ones a launch found
 * (`isFoundAtLaunchNote`). It starts no turn, and nothing in the chat shows
 * it but the last.
 */
export function isQuietTaskNote(message: NoteLike): boolean {
  return (
    isTaskNote(message) &&
    newsIn(message).every(
      (part) => part.type === "data-taskEvent" && part.data.quiet === true,
    )
  );
}

/**
 * Whether a message is the note a launch writes of tasks that ended just
 * before the app closed. It starts no turn, and the chat shows it, with the
 * offer to go on from it.
 */
export function isFoundAtLaunchNote(message: NoteLike): boolean {
  return (
    isTaskNote(message) &&
    newsIn(message).every(
      (part) =>
        part.type === "data-taskEvent" && part.data.foundAtLaunch === true,
    )
  );
}

/**
 * Whether the chat shows a note about its tasks. One that woke the chat is
 * followed by the reply, which says it. One of a stop or found at launch
 * wakes nothing, so it is the only word in the chat that the task ended.
 */
export function isTaskNoteShown({
  events,
  foundAtLaunch,
}: SessionMessageDataPart.TaskEventDataPart): boolean {
  return (
    foundAtLaunch === true ||
    events.some(
      ({ stoppedBy }) => stoppedBy === "app" || stoppedBy === "person",
    )
  );
}

/** Whether a message is the note naming the tasks the app's closing cut off. */
export function isAppClosedNote(message: NoteLike): boolean {
  return namesOnlyTasksStoppedBy(message, ["app"]);
}

/** Whether a message is that note (`isAppClosedNote`) for chats restarting, with the app open throughout. */
export function isRestartNote(message: NoteLike): boolean {
  return (
    isAppClosedNote(message) &&
    newsIn(message).every(
      (part) =>
        part.type === "data-taskEvent" &&
        part.data.events.every((event) => event.restarted === true),
    )
  );
}

function namesOnlyTasksStoppedBy(
  message: NoteLike,
  stoppers: readonly Stopper[],
): boolean {
  const news = newsIn(message);
  return (
    message.role === "user" &&
    news.length > 0 &&
    news.every(
      (part) =>
        part.type === "data-taskEvent" &&
        // One that ends a box others finished in wakes the chat for them.
        part.data.earlier === undefined &&
        part.data.events.length > 0 &&
        part.data.events.every(
          ({ stoppedBy }) =>
            stoppedBy !== undefined && stoppers.includes(stoppedBy),
        ),
    )
  );
}

/** Whether a message is only news of tasks, which nobody typed. */
export function isTaskNote(message: NoteLike): boolean {
  const news = newsIn(message);
  return (
    message.role === "user" &&
    news.length > 0 &&
    news.every(({ type }) => type === "data-taskEvent")
  );
}

/**
 * A message's parts but those that go with it whoever wrote it: the layout
 * and the open questions a note is saved with, which leave it the note it is.
 */
function newsIn({ parts }: NoteLike) {
  return parts.filter(
    ({ type }) => SessionMessageDataPart.kindOf(type)?.author !== "any",
  );
}

/**
 * When the app closed on a reply: as it was being written, or on a call it
 * had asked for. Undefined for a message the app didn't close on.
 */
export function closedOnAt({
  metadata: { createdAt, error, finishedAt },
  parts,
  role,
}: ReplyLike): Date | undefined {
  if (role !== "assistant") {
    return undefined;
  }
  if (error) {
    return error.kind === "aborted" && error.appClosed
      ? (finishedAt ?? createdAt)
      : undefined;
  }
  for (const part of parts.toReversed()) {
    if (part.type === "step") {
      if (part.appClosed) {
        return part.metadata.endedAt ?? createdAt;
      }
    } else if (
      isToolPart(part) &&
      part.state === "output-error" &&
      isInterruptedByClosing(part.errorText)
    ) {
      return part.metadata.endedAt;
    }
  }
  return undefined;
}

/**
 * Whether what closed on a reply (`closedOnAt`) was chats restarting, a run
 * of the workspace's host process ending while the app stayed open, rather
 * than the app closing.
 */
export function isRestartedOn({
  metadata: { error },
  parts,
  role,
}: ReplyLike): boolean {
  if (role !== "assistant") {
    return false;
  }
  if (error) {
    return error.kind === "aborted" && error.restarted === true;
  }
  return parts.some((part) =>
    part.type === "step"
      ? part.restarted === true
      : isToolPart(part) &&
        part.state === "output-error" &&
        isInterruptedByRestart(part.errorText),
  );
}

/**
 * Where a session's conversation got to: its last message, past the notes the
 * app's closing leaves after it and those of tasks whose box works on or that
 * ended on a folder card. A reply the app closed on is still the one to carry
 * on from when all that follows is news of tasks or arrived before the
 * app closed, as a message typed while the reply was being written does.
 */
export function lastBeforeClosing<T extends ReplyLike>(
  messages: readonly T[],
): T | undefined {
  const replyAt = messages.findLastIndex(({ role }) => role === "assistant");
  const reply = messages[replyAt];
  const closedAt = reply && closedOnAt(reply);
  return closedAt &&
    messages
      .slice(replyAt + 1)
      .every(
        (message) =>
          isTaskNote(message) || message.metadata.createdAt <= closedAt,
      )
    ? reply
    : messages.findLast(
        (message) => !isAppClosedNote(message) && !isQuietTaskNote(message),
      );
}
