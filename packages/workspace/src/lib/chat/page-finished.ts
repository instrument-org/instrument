import {
  fetchAISDKModel,
  fetchModel,
  providerOptionsForModel,
} from "@instrument-org/ai-gateway";
import { generateText } from "ai";

import { aiGatewayFetch } from "../../logic/ai-gateway-fetch";
import {
  PAGE_FINISHED_INSTRUCTIONS,
  pageFinishedPrompt,
} from "../../model-text/request/page-finished-instructions";
import { type ChatId } from "../../schemas/chat-id";
import { activityTelemetry, connectionFor } from "../activity/record";
import { chatModelURI } from "../chat-settings";
import { SHORT_ANSWER_MAX_OUTPUT_TOKENS } from "../llm-token-limits";
import { type ModelAccess } from "../model-access/model-access";
import { report } from "../reporter";
import { withoutInlineThinking } from "../without-inline-thinking";

const LOOK_TIMEOUT_MS = 30_000;

/**
 * Whether a page the chat handed the user shows that they have done what they
 * were asked, by one call to the chat's own model at low effort. No when the
 * chat has no model or the answer can't be read.
 */
export async function pageShowsFinished(
  models: ModelAccess,
  chatId: ChatId,
  page: Parameters<typeof pageFinishedPrompt>[0],
): Promise<boolean> {
  const modelURI = await chatModelURI(models, chatId);
  if (!modelURI) {
    return false;
  }
  const configs = models.getAIProviderConfigs();
  const shared = {
    captureException: report,
    configs,
    modelCache: models.modelCache,
    modelRoutes: models.modelRoutes,
    modelURI,
  };
  const model = await fetchModel(shared);
  if (!model.ok) {
    return false;
  }
  const aiSDKModel = await fetchAISDKModel({
    ...shared,
    gatewayFetch: aiGatewayFetch,
  });
  if (!aiSDKModel.ok) {
    return false;
  }
  const result = await generateText({
    abortSignal: AbortSignal.timeout(LOOK_TIMEOUT_MS),
    instructions: PAGE_FINISHED_INSTRUCTIONS,
    maxOutputTokens: SHORT_ANSWER_MAX_OUTPUT_TOKENS,
    model: aiSDKModel.value,
    prompt: pageFinishedPrompt(page),
    providerOptions: providerOptionsForModel(aiSDKModel.value, {
      effort: "low",
      reasoning: model.value.reasoning,
    }),
    telemetry: activityTelemetry({
      chatId,
      connection: connectionFor(configs, model.value.params.providerConfigId),
      purpose: "page-check",
    }),
  });
  return saysFinished(result.text);
}

/** Whether a look's answer ends on the word for a page that is finished with. */
export function saysFinished(answer: string): boolean {
  const last = withoutInlineThinking(answer).trim().split("\n").at(-1);
  return /^\W*finished\W*$/i.test(last ?? "");
}
