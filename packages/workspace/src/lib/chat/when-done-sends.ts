import { type WorkspaceActorRef } from "../../machines/workspace";
import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { type WhenDoneSend } from "./when-done";

function liveSessions(workspaceRef: WorkspaceActorRef, chatId: ChatId) {
  return (
    workspaceRef.getSnapshot().context.sessionRefsByChatId.get(chatId) ?? []
  ).filter((ref) => ref.getSnapshot().status === "active");
}

/**
 * Hands a message to the session to go once its turn ends, and says whether
 * it took it: only while the session's agent runs. Not taken, the message is
 * sent as any other, which is what Send when done does while nothing works.
 */
export function waitForTurnEnd({
  chatId,
  send,
  sessionId,
  workspaceRef,
}: {
  chatId: ChatId;
  send: WhenDoneSend;
  sessionId: StoreId.Session;
  workspaceRef: WorkspaceActorRef;
}): boolean {
  const sessionRef = liveSessions(workspaceRef, chatId).find(
    (ref) => ref.getSnapshot().context.sessionId === sessionId,
  );
  if (sessionRef === undefined) {
    return false;
  }
  sessionRef.send({ send, type: "sendWhenDone" });
  return sessionRef
    .getSnapshot()
    .context.whenDone.some((each) => each.id === send.id);
}

/**
 * Takes messages waiting for a turn to end out of the chat's sessions, and
 * answers with them: those named, or every one of the session named, or of
 * the whole chat. Their drafts are the caller's to settle.
 */
export function takeWhenDone({
  chatId,
  ids,
  sessionId,
  workspaceRef,
}: {
  chatId: ChatId;
  ids?: readonly string[];
  sessionId?: StoreId.Session;
  workspaceRef: WorkspaceActorRef;
}): WhenDoneSend[] {
  return liveSessions(workspaceRef, chatId).flatMap((sessionRef) => {
    const { context } = sessionRef.getSnapshot();
    if (sessionId !== undefined && context.sessionId !== sessionId) {
      return [];
    }
    const taken = context.whenDone.filter(
      (send) => ids === undefined || ids.includes(send.id),
    );
    if (taken.length > 0) {
      sessionRef.send({
        ids: taken.map(({ id }) => id),
        type: "dropWhenDone",
      });
    }
    return taken;
  });
}

/**
 * New words for a message waiting for its turn to end, answering with the
 * message as it was, whose draft is the caller's to give the same words;
 * undefined once it has gone.
 */
export function editWhenDone({
  chatId,
  id,
  prompt,
  workspaceRef,
}: {
  chatId: ChatId;
  id: string;
  prompt: string;
  workspaceRef: WorkspaceActorRef;
}): undefined | WhenDoneSend {
  for (const sessionRef of liveSessions(workspaceRef, chatId)) {
    const send = sessionRef
      .getSnapshot()
      .context.whenDone.find((each) => each.id === id);
    if (send !== undefined) {
      sessionRef.send({ id, prompt, type: "editWhenDone" });
      return send;
    }
  }
  return undefined;
}

/**
 * Stop and send on a queued message: the step in flight stops, and
 * everything the session has waiting goes to the agent as its next turn.
 * Says whether it did: not once the agent has the message, or is writing it
 * into its turn or starting one on it, which a stop would only cut off.
 */
export function stopAndSendQueued({
  chatId,
  messageId,
  workspaceRef,
}: {
  chatId: ChatId;
  messageId: StoreId.Message;
  workspaceRef: WorkspaceActorRef;
}): boolean {
  const isIt = (message: { id: StoreId.Message }) => message.id === messageId;
  const sessionRef = liveSessions(workspaceRef, chatId).find((ref) =>
    ref.getSnapshot().context.queuedMessages.some(isIt),
  );
  const session = sessionRef?.getSnapshot();
  if (sessionRef === undefined || !session?.matches("Agent")) {
    return false;
  }
  const agent = session.context.agentRef?.getSnapshot();
  if (
    agent?.status === "active" &&
    agent.matches("SavingSteeringMessages") &&
    agent.context.steeringMessages.some(isIt)
  ) {
    return false;
  }
  sessionRef.send({ reason: "superseded", type: "stop" });
  return true;
}

/**
 * Stop and Send on a message waiting for the turn to end: the step in
 * flight stops, and everything waiting goes to the agent together as its
 * next turn, as a newer message superseding the reply would.
 */
export function stopAndSendWhenDone({
  chatId,
  workspaceRef,
}: {
  chatId: ChatId;
  workspaceRef: WorkspaceActorRef;
}): boolean {
  const sessionRef = liveSessions(workspaceRef, chatId).find(
    (ref) => ref.getSnapshot().context.whenDone.length > 0,
  );
  sessionRef?.send({ reason: "superseded", type: "stop" });
  return sessionRef !== undefined;
}
