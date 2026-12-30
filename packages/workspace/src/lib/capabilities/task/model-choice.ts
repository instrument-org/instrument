import { type AIGatewayModelURI, fetchModel } from "@instrument-org/ai-gateway";

import { chatModelURI } from "../../chat-settings";
import { type ChatId } from "../../../schemas/chat-id";
import { report } from "../../reporter";
import { type ModelAccess } from "../../model-access/model-access";

/**
 * The model this conversation's picker is on, which is the one every task it
 * starts or messages runs on. Read at each command rather than kept with the
 * task, so a task the conversation reuses after the user switches models moves
 * with the picker at the next message it is sent.
 */
export async function chatModel(
  command: string,
  { chatId, models }: { chatId: ChatId; models: ModelAccess },
) {
  const modelURI = await chatModelURI(models, chatId);
  if (!modelURI) {
    throw new Error(
      `${command}: this conversation has not chosen a model yet, so there is none to run a task on.`,
    );
  }
  return await modelAt(command, modelURI, models);
}

/**
 * The model a message from another chat runs on in the chat `chatId`: the one
 * its picker is on, or this computer's default where none was ever chosen in
 * it, as it would for a message the user typed there.
 */
export async function messagedChatModel(
  command: string,
  { chatId, models }: { chatId: ChatId; models: ModelAccess },
) {
  const modelURI =
    (await chatModelURI(models, chatId)) ?? (await models.defaultModelURI?.());
  if (!modelURI) {
    throw new Error(
      `${command}: ${chatId} has no model chosen, and this computer has no default model to run it on.`,
    );
  }
  return await modelAt(command, modelURI, models);
}

async function modelAt(
  command: string,
  modelURI: AIGatewayModelURI.Type,
  models: ModelAccess,
) {
  const result = await fetchModel({
    captureException: report,
    configs: models.getAIProviderConfigs(),
    modelCache: models.modelCache,
    modelRoutes: models.modelRoutes,
    modelURI,
  });
  if (!result.ok) {
    throw new Error(`${command}: model ${modelURI}: ${result.error.message}`);
  }
  return { model: result.value, modelURI };
}
