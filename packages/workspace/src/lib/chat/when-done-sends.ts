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

/** New words for a message waiting for its turn to end; false once it has gone. */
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
}): boolean {
  const sessionRef = liveSessions(workspaceRef, chatId).find((ref) =>
    ref.getSnapshot().context.whenDone.some((send) => send.id === id),
  );
  sessionRef?.send({ id, prompt, type: "editWhenDone" });
  return sessionRef !== undefined;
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
