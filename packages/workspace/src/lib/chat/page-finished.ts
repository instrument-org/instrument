import {
  fetchAISDKModel,
  fetchModel,
  providerOptionsForModel,
} from "@instrument-org/ai-gateway";
import { generateText } from "ai";

import { getWorkspaceServerURL } from "../../logic/server/url";
import {
  PAGE_FINISHED_INSTRUCTIONS,
  pageFinishedPrompt,
} from "../../model-text/request/page-finished-instructions";
import { type ChatId } from "../../schemas/chat-id";
import { activityTelemetry, connectionFor } from "../activity/record";
import { chatModelURI } from "../chat-settings";
import { SHORT_ANSWER_MAX_OUTPUT_TOKENS } from "../llm-token-limits";
import { withoutInlineThinking } from "../without-inline-thinking";
import { getWorkspaceConfig } from "../workspace-config";

const LOOK_TIMEOUT_MS = 30_000;

/**
 * Whether a page the chat handed the user shows that they have done what they
 * were asked, by one call to the chat's own model at low effort. No when the
 * chat has no model or the answer can't be read.
 */
export async function pageShowsFinished(
  chatId: ChatId,
  page: Parameters<typeof pageFinishedPrompt>[0],
): Promise<boolean> {
  const modelURI = await chatModelURI(chatId);
  if (!modelURI) {
    return false;
  }
  const workspaceConfig = getWorkspaceConfig();
  const configs = workspaceConfig.getAIProviderConfigs();
  const shared = {
    captureException: workspaceConfig.captureException,
    configs,
    modelCache: workspaceConfig.modelCache,
    modelRoutes: workspaceConfig.modelRoutes,
    modelURI,
  };
  const model = await fetchModel(shared);
  if (!model.ok) {
    return false;
  }
  const aiSDKModel = await fetchAISDKModel({
    ...shared,
    workspaceServerURL: getWorkspaceServerURL(),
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
