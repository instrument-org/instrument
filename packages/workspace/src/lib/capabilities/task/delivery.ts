import { ChatWrites } from "../../chat-writes";
import { isWorking } from "../../chat/activity";
import { type ChatTask } from "../../chat/children";
import { newMessage } from "../../new-message";
import { type ChatId } from "../../../schemas/chat-id";
import { type SessionMessageDataPart } from "../../../schemas/session/message-data-part";
import { chatModel } from "./model-choice";
import { type WorkspaceServices } from "../../workspace-services";

/**
 * Puts the chat's message into a task, as words from the chat rather than
 * from the user: saved at once, so the task's transcript shows it
 * the moment it was sent, then handed to its session, which runs it now when
 * the task is idle and at its next step when it is working (at once, its step
 * in flight stopped, with `interrupt`). Says whether the task was working.
 */
export async function deliver({
  answer,
  command,
  context,
  interrupt = false,
  prompt,
  services,
  task,
}: {
  answer?: SessionMessageDataPart.FromChatDataPart["answer"];
  command: string;
  context: { chatId: ChatId };
  interrupt?: boolean;
  prompt: string;
  services: WorkspaceServices;
  task: ChatTask;
}) {
  const { model, modelURI } = await chatModel(command, {
    chatId: context.chatId,
    models: services.models,
  });
  const sessionId = task.id;
  const message = await newMessage({
    fromChat: { ...(answer && { answer }), kind: "message", text: prompt },
    modelURI,
    prompt: "",
    services,
    sessionId,
    chatId: task.chatId,
  });
  if (message.isErr()) {
    throw message.error;
  }
  const running = isWorking(services.workspace, task.chatId, sessionId);
  const written = await ChatWrites.sendMessage(message.value, task.chatId);
  if (written.isErr()) {
    throw written.error;
  }
  services.workspace.addMessage({
    id: task.chatId,
    interrupt,
    message: written.value,
    model,
    saved: true,
    sessionId,
  });
  return { message: written.value, running };
}
