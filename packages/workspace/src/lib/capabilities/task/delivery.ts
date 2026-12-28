import { ChatWrites } from "../../chat-writes";
import { isWorking } from "../../chat/activity";
import { type ChatTask } from "../../chat/children";
import { newMessage } from "../../new-message";
import { getWorkspaceActorRef } from "../../workspace-actor-ref";
import { type SessionMessageDataPart } from "../../../schemas/session/message-data-part";
import { type chatModel } from "./model-choice";

/**
 * Puts a chat's message into a task or another chat, as words from the chat
 * rather than from the user: saved at once, so the transcript there shows it
 * the moment it was sent, then handed to the session, which runs it now when
 * idle and at its next step when it is working (at once, its step in flight
 * stopped, with `interrupt`). Says whether the session was working.
 */
export async function deliver({
  answer,
  from,
  interrupt = false,
  modelChoice: { model, modelURI },
  prompt,
  to,
}: {
  answer?: SessionMessageDataPart.FromChatDataPart["answer"];
  /** The chat that wrote it, where it goes to another chat. */
  from?: SessionMessageDataPart.FromChatDataPart["from"];
  interrupt?: boolean;
  modelChoice: Awaited<ReturnType<typeof chatModel>>;
  prompt: string;
  to: Pick<ChatTask, "chatId" | "id">;
}) {
  const sessionId = to.id;
  const message = await newMessage({
    fromChat: {
      ...(answer && { answer }),
      ...(from && { from }),
      kind: "message",
      text: prompt,
    },
    modelURI,
    prompt: "",
    sessionId,
    chatId: to.chatId,
  });
  if (message.isErr()) {
    throw message.error;
  }
  const running = isWorking(to.chatId, sessionId);
  const written = await ChatWrites.sendMessage(message.value, to.chatId);
  if (written.isErr()) {
    throw written.error;
  }
  getWorkspaceActorRef().send({
    type: "addMessage",
    value: {
      id: to.chatId,
      interrupt,
      message: written.value,
      model,
      saved: true,
      sessionId,
    },
  });
  return { message: written.value, running };
}
