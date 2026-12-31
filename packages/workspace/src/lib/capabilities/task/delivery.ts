import { chatModelChoice } from "../../chat-settings";
import { ChatWrites } from "../../chat-writes";
import { isWorking } from "../../chat/activity";
import { type ChatTask } from "../../chat/children";
import { newMessage } from "../../new-message";
import { type SessionMessageDataPart } from "../../../schemas/session/message-data-part";
import { type chatModel } from "./model-choice";
import { type WorkspaceServices } from "../../workspace-services";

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
  services,
  to,
}: {
  answer?: SessionMessageDataPart.FromChatDataPart["answer"];
  /** The chat that wrote it, where it goes to another chat. */
  from?: SessionMessageDataPart.FromChatDataPart["from"];
  interrupt?: boolean;
  modelChoice: Awaited<ReturnType<typeof chatModel>>;
  prompt: string;
  services: WorkspaceServices;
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
    services,
    sessionId,
    chatId: to.chatId,
  });
  if (message.isErr()) {
    throw message.error;
  }
  const running = isWorking(services.workspace, to.chatId, sessionId);
  const written = await ChatWrites.sendMessage(message.value, to.chatId);
  if (written.isErr()) {
    throw written.error;
  }
  services.workspace.addMessage({
    id: to.chatId,
    choice: (await chatModelChoice(to.chatId)) ?? null,
    interrupt,
    message: written.value,
    model,
    saved: true,
    sessionId,
  });
  return { message: written.value, running };
}
