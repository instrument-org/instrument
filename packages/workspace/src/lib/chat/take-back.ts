import { err, type Result } from "neverthrow";
import { sleep } from "radashi";

import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { draftUnderWay, forgetDraft } from "../drafts/under-way";
import { type TypedError } from "../errors";
import { type Workspace } from "../workspace";
import { isWorking } from "./activity";
import { unansweredMessages } from "./unanswered-messages";

/** How long a take-back waits for the turn its Stop ended to wind down. */
const WIND_DOWN_MS = 15_000;

/**
 * Messages taken back, by the drafts they were sent from, oldest first: a
 * draft is kept, folder and all, until its message is answered, so taking a
 * message back is giving the person that draft again.
 */
export interface TakenBack {
  draftIds: string[];
}

/**
 * Takes back the chat's messages its Stop reached before the model answered
 * them (`unansweredMessages`): once the stopped turn has wound down, they and
 * the empty reply under them go from the session, as a retraction every
 * device reads, and the drafts they were sent from are answered for the
 * window to give back. Nothing when the model had answered, the turn is still
 * stopping after a while, or no message's draft is still under way, which
 * leaves nothing to give back: a message from no draft stays where it is, and
 * so does one whose turn ended before this one, as its draft went with that
 * turn (a failed turn tried again, a message sent after one).
 * `leavesWork` when what the stopped turn did stays above them, which the
 * chat still says was stopped.
 */
export async function takeBackUnanswered({
  chatId,
  sessionId,
  workspace,
}: {
  chatId: ChatId;
  sessionId: StoreId.Session;
  workspace: Workspace;
}): Promise<(TakenBack & { leavesWork: boolean }) | undefined> {
  const until = Date.now() + WIND_DOWN_MS;
  while (isWorking(workspace, chatId, sessionId)) {
    if (Date.now() > until) {
      return undefined;
    }
    await sleep(50);
  }
  const read = await ChatReads.history({ chatId, sessionId });
  if (read.isErr()) {
    return undefined;
  }
  const history = read.value.messages;
  const found = unansweredMessages(history, sessionId);
  const fromDrafts = (found?.messages ?? []).filter(
    ({ metadata: { fromDraft } }) =>
      fromDraft !== undefined && draftUnderWay(fromDraft) !== undefined,
  );
  const [first] = fromDrafts;
  if (found === undefined || first === undefined) {
    return undefined;
  }
  const kept = new Set(
    found.messages
      .filter((message) => !fromDrafts.includes(message))
      .map(({ id }) => id),
  );
  const messageIds = found.takesOut
    .slice(found.takesOut.indexOf(first.id))
    .filter((id) => !kept.has(id));
  const retracted = await retractKeepingRollover({
    chatId,
    history,
    messageIds,
    sessionId,
  });
  if (retracted.isErr()) {
    return undefined;
  }
  const draftIds = fromDrafts.flatMap(({ metadata }) =>
    metadata.fromDraft === undefined ? [] : [metadata.fromDraft],
  );
  for (const draftId of draftIds) {
    forgetDraft(draftId);
  }
  const left = history.findLast(
    (message) =>
      message.metadata.sessionId === sessionId &&
      !messageIds.includes(message.id) &&
      (message.role === "assistant" || message.role === "user"),
  );
  return {
    draftIds,
    leavesWork:
      left?.role === "assistant" && left.metadata.finishReason !== "stop",
  };
}

/**
 * Takes the messages out of the session, first moving its rollover to the
 * newest message that stays when the boundary is one of them: a boundary
 * naming a message the session no longer has is one it cannot place, so the
 * next request would send the whole history and ask for its summary again.
 * The mark, summary and all, is copied onto the new boundary.
 */
export async function retractKeepingRollover({
  chatId,
  history,
  messageIds,
  sessionId,
}: {
  chatId: ChatId;
  history: readonly SessionMessage.WithParts[];
  messageIds: StoreId.Message[];
  sessionId: StoreId.Session;
}): Promise<Result<void, TypedError.Storage>> {
  const session = await ChatReads.session({ chatId, sessionId });
  const boundary = session.isOk()
    ? session.value.rolledOverAfterMessageId
    : undefined;
  const taken = new Set<string>(messageIds);
  const kept =
    boundary !== undefined && taken.has(boundary)
      ? history.findLast(
          (message) => message.id < boundary && !taken.has(message.id),
        )
      : undefined;
  const mark = history
    .find((message) => message.id === boundary)
    ?.parts.find(
      (part) =>
        part.type === "data-contextRollover" &&
        part.metadata.sessionId === sessionId,
    );
  if (session.isOk() && kept !== undefined) {
    const moved = await ChatWrites.rollover({
      after: kept.id,
      chatId,
      sessionId,
      usableTokens: session.value.rolledOverUnderUsableTokens,
      windows: session.value.rolloverWindows,
    });
    if (moved.isErr()) {
      return err(moved.error);
    }
    if (mark?.type === "data-contextRollover") {
      await ChatWrites.savePart(
        {
          data: mark.data,
          metadata: {
            createdAt: new Date(),
            id: StoreId.newPartId(),
            messageId: kept.id,
            sessionId,
          },
          type: "data-contextRollover",
        },
        chatId,
      );
    }
  }
  return ChatWrites.retract(chatId, sessionId, messageIds);
}

/**
 * Undo Send on a message waiting for the agent to read it: the session
 * takes it out of its queue, it goes from the records as a retraction every
 * device reads, and the draft it was sent from is answered for the window to
 * give back. `sent` once the agent has it, or is starting a turn on it, which
 * leaves it where it is; nothing when no running session has it queued, or it
 * came from no draft, which has nothing to give back.
 */
export async function takeBackQueued({
  chatId,
  messageId,
  workspace,
}: {
  chatId: ChatId;
  messageId: StoreId.Message;
  workspace: Workspace;
}): Promise<TakenBack | "sent" | undefined> {
  const sessions = workspace.sessionRefsByChatId.get(chatId) ?? [];
  const queuedIn = (ref: (typeof sessions)[number]) =>
    ref
      .getSnapshot()
      .context.queuedMessages.find((message) => message.id === messageId);
  const sessionRef = sessions.find((ref) => queuedIn(ref) !== undefined);
  const draftId = sessionRef && queuedIn(sessionRef)?.metadata.fromDraft;
  if (sessionRef === undefined || draftId === undefined) {
    return undefined;
  }
  sessionRef.send({ messageId, type: "withdraw" });
  if (queuedIn(sessionRef) !== undefined) {
    return "sent";
  }
  const retracted = await ChatWrites.retract(
    chatId,
    sessionRef.getSnapshot().context.sessionId,
    [messageId],
  );
  if (retracted.isErr()) {
    return undefined;
  }
  forgetDraft(draftId);
  return { draftIds: [draftId] };
}
