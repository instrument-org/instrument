import { type LanguageModelV4 } from "@ai-sdk/provider";
import {
  APP_NAME,
  ATTRIBUTION_URL,
  OUR_MODELS,
  type WorkspaceServerURL,
} from "@instrument-org/shared";
import {
  defaultSettingsMiddleware,
  type LanguageModelMiddleware,
  wrapLanguageModel,
} from "ai";

import { type AIGatewayProviderConfig } from "../schemas/provider-config";
import { internalURL } from "./internal-url";
import { internalAPIKey } from "./key-for-provider";

/**
 * Language models for an OpenRouter-shaped config: by model id, either the
 * OpenAI Responses model or `chat`, the OpenRouter provider's own, both
 * reached through the config's gateway URL. `sourceModelIdOf` names the model
 * an alias such as `instrument/auto` resolves to right now, which decides the
 * alias's shape. A chat model that `drawsPictures` is asked for them with every
 * request, since OpenRouter sends words alone otherwise.
 */
export async function createOpenRouterLanguageModel({
  chat,
  config,
  drawsPictures = () => false,
  fetch,
  sourceModelIdOf = () => undefined,
  workspaceServerURL,
}: {
  chat: (modelId: string) => LanguageModelV4;
  config: AIGatewayProviderConfig.Type;
  drawsPictures?: (modelId: string) => boolean;
  fetch?: typeof globalThis.fetch;
  sourceModelIdOf?: (modelId: string) => string | undefined;
  workspaceServerURL: WorkspaceServerURL;
}): Promise<(modelId: string) => LanguageModelV4> {
  const { createOpenAI } = await import("@ai-sdk/openai");
  const openai = createOpenAI({
    apiKey: internalAPIKey(),
    baseURL: internalURL({ config, workspaceServerURL }),
    fetch,
    // The app attribution the OpenRouter provider sends on the chat path.
    headers: {
      "HTTP-Referer": ATTRIBUTION_URL,
      "X-OpenRouter-Title": APP_NAME,
    },
  });
  const middleware = openRouterResponsesMiddleware(config);
  return (modelId) =>
    isServedThroughResponses(modelId, sourceModelIdOf(modelId))
      ? wrapLanguageModel({ middleware, model: openai.responses(modelId) })
      : drawsPictures(modelId)
        ? wrapLanguageModel({
            middleware: picturesMiddleware,
            model: chat(modelId),
          })
        : chat(modelId);
}

const picturesMiddleware = defaultSettingsMiddleware({
  settings: {
    providerOptions: { openrouter: { modalities: ["image", "text"] } },
  },
});

/**
 * Whether a model behind an OpenRouter-shaped config is asked through
 * OpenRouter's Responses API rather than its Chat Completions API.
 *
 * GPT-5 models write an answer as message items with a `phase`, commentary
 * and then the final answer, and OpenAI says a history that drops the phase
 * degrades them. Chat Completions has one string per reply, so the bridge
 * concatenates the items with a blank line and the phase is gone; on a turn
 * whose commentary and final answer are the same words, the reply arrives as
 * that line said twice. The Responses API carries each item with its phase.
 *
 * Only OpenAI's models go this way, and our own aliases whose `sourceModelId`,
 * the model our gateway resolves them to right now, is one of OpenAI's. Every
 * other vendor stays on Chat Completions, where the OpenRouter provider
 * carries that vendor's reasoning fixes (Anthropic's thinking signatures,
 * Gemini's thought signatures).
 *
 * An alias with no `sourceModelId`, from a gateway that does not report one,
 * goes to Responses. Every alias such a gateway serves resolves to an OpenAI
 * model, and OpenRouter's Responses API answers other vendors too, so a wrong
 * guess that way still gets an answer, only without the vendor's reasoning
 * replay; a wrong guess the other way puts a GPT-5 model on the path that
 * loses its phase.
 */
export function isServedThroughResponses(
  modelId: string,
  sourceModelId: string | undefined,
): boolean {
  if (modelId.startsWith(`${OUR_MODELS.prefix}/`)) {
    return sourceModelId === undefined || isOpenAIModel(sourceModelId);
  }
  return isOpenAIModel(modelId);
}

function isOpenAIModel(modelId: string): boolean {
  return modelId.startsWith("openai/");
}

/**
 * The provider options every request through OpenRouter's Responses API has
 * to carry, put on the model so no caller can leave them off.
 *
 * `store: false` because OpenRouter keeps nothing between requests: with
 * storage on, the SDK replays an earlier reply as a reference to its item id,
 * which nothing upstream can resolve. `user` is the same for every request
 * under a config, the way the Chat Completions path already sends it, so
 * OpenRouter's caching stays consistent across turns. A caller's own
 * `openai` options still win over either.
 */
export function openRouterResponsesMiddleware(
  config: AIGatewayProviderConfig.Type,
): LanguageModelMiddleware {
  const user =
    config.type === "openrouter" ? config.cacheIdentifier : undefined;
  return defaultSettingsMiddleware({
    settings: {
      providerOptions: {
        openai: { store: false, ...(user === undefined ? {} : { user }) },
      },
    },
  });
}
