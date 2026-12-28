import { type AIGatewayModelURI, fetchModel } from "@instrument-org/ai-gateway";

import { chatModelURI } from "../../chat-settings";
import { getWorkspaceConfig } from "../../workspace-config";
import { type ChatId } from "../../../schemas/chat-id";

/**
 * The model this conversation's picker is on, which is the one every task it
 * starts or messages runs on. Read at each command rather than kept with the
 * task, so a task the conversation reuses after the user switches models moves
 * with the picker at the next message it is sent.
 */
export async function chatModel(command: string, context: { chatId: ChatId }) {
  const modelURI = await chatModelURI(context.chatId);
  if (!modelURI) {
    throw new Error(
      `${command}: this conversation has not chosen a model yet, so there is none to run a task on.`,
    );
  }
  return await modelAt(command, modelURI);
}

/**
 * The model a message from another chat runs on in the chat `chatId`: the one
 * its picker is on, or this computer's default where none was ever chosen in
 * it, as it would for a message the user typed there.
 */
export async function messagedChatModel(command: string, chatId: ChatId) {
  const modelURI =
    (await chatModelURI(chatId)) ??
    (await getWorkspaceConfig().defaultModelURI?.());
  if (!modelURI) {
    throw new Error(
      `${command}: ${chatId} has no model chosen, and this computer has no default model to run it on.`,
    );
  }
  return await modelAt(command, modelURI);
}

async function modelAt(command: string, modelURI: AIGatewayModelURI.Type) {
  const workspaceConfig = getWorkspaceConfig();
  const result = await fetchModel({
    captureException: workspaceConfig.captureException,
    configs: workspaceConfig.getAIProviderConfigs(),
    modelCache: workspaceConfig.modelCache,
    modelRoutes: workspaceConfig.modelRoutes,
    modelURI,
  });
  if (!result.ok) {
    throw new Error(`${command}: model ${modelURI}: ${result.error.message}`);
  }
  return { model: result.value, modelURI };
}
