import {
  type CaptureExceptionFunction,
  isExpectedNetworkError,
  OUR_PROVIDER_CONFIG,
} from "@instrument-org/shared";
import { Result } from "typescript-result";
import { z } from "zod";

import { AIGatewayModel } from "../schemas/model";
import { type AIGatewayProviderConfig } from "../schemas/provider-config";
import { withClaudeAutoCompactLimit } from "./claude-auto-compact-limit";
import { demoteSupersededModels } from "./demote-superseded-models";
import { markReplacedModels } from "./mark-replaced-models";
import { demoteVariantsOfListedModels } from "./demote-variants-of-listed-models";
import { TypedError } from "./errors";
import { fetchAndParseAnthropicModels } from "./fetch-models/anthropic";
import { fetchAndParseChatGPTAccountModels } from "./fetch-models/chatgpt";
import { fetchAndParseGoogleModels } from "./fetch-models/google";
import { fetchAndParseOpenAIModels } from "./fetch-models/openai";
import { fetchAndParseOpenAICompatibleModels } from "./fetch-models/openai-compatible";
import { fetchAndParseOpenCodeModels } from "./fetch-models/opencode";
import { fetchModelsForOpenRouter } from "./fetch-models/openrouter";
import { isWorkersAiProviderConfig } from "./fetch-models/parse-workers-ai-base-url";
import { fetchModelsForVercel } from "./fetch-models/vercel";
import { fetchAndParseWorkersAiModels } from "./fetch-models/workers-ai";
import { fetchAndParseXAIModels } from "./fetch-models/xai";
import { withServedImageInput } from "./model-details";
import { type ModelCache } from "./model-cache";

const capturedErrors = new Set<string>();
const TRANSIENT_FETCH_ERROR_PATTERN =
  /network|timed out|fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN/i;

export function fetchModelsForProvider(
  config: AIGatewayProviderConfig.Type,
  {
    captureException,
    modelCache,
  }: { captureException: CaptureExceptionFunction; modelCache: ModelCache },
) {
  const onDropped = (error: Error) => {
    captureOnce(config, error, captureException);
  };
  return (
    Result.fromAsyncCatching(
      async () => {
        switch (config.type) {
          case "anthropic": {
            return fetchAndParseAnthropicModels(config, onDropped);
          }
          case "chatgpt-account": {
            return fetchAndParseChatGPTAccountModels(config, onDropped);
          }
          case "claude-account": {
            const { fetchClaudeAccountModels } =
              await import("./providers/claude-account/models");
            return fetchClaudeAccountModels(config);
          }
          case "google": {
            return fetchAndParseGoogleModels(config, onDropped);
          }
          case "openai": {
            return fetchAndParseOpenAIModels(config, onDropped);
          }
          case "openai-compatible": {
            if (isWorkersAiProviderConfig(config)) {
              return fetchAndParseWorkersAiModels(config, onDropped);
            }
            return fetchAndParseOpenAICompatibleModels(config, onDropped);
          }
          case "opencode-go":
          case "opencode-zen": {
            return fetchAndParseOpenCodeModels(config, onDropped);
          }
          case "openrouter":
          case OUR_PROVIDER_CONFIG.type: {
            return fetchModelsForOpenRouter(config, onDropped);
          }
          case "vercel": {
            return fetchModelsForVercel(config, onDropped);
          }
          case "grok-account":
          case "x-ai": {
            return fetchAndParseXAIModels(config, onDropped);
          }
          case "cerebras":
          case "deepinfra":
          case "deepseek":
          case "fireworks":
          case "groq":
          case "huggingface":
          case "jan":
          case "lmstudio":
          case "localai":
          case "minimax":
          case "mistral":
          case "novita":
          case "ollama":
          case "together":
          case "z-ai": {
            return fetchAndParseOpenAICompatibleModels(config, onDropped);
          }
        }
      },
      (error) => {
        return new TypedError.Unknown("Failed to fetch models for provider", {
          cause: error,
        });
      },
    )
      .map((rawModels) => {
        // The one place that holds a provider's whole list, which is what the
        // variant, supersession and replacement rules need to see, and it runs
        // before the cache write so a cached read carries the same tags a fresh
        // fetch would.
        // Variants go first, so a Pro or Fast build cannot stand as its series'
        // current release and demote the base model it is a step up from.
        const models = markReplacedModels(
          demoteSupersededModels(
            demoteVariantsOfListedModels(
              representableModels(rawModels, config, captureException),
            ),
          ),
        ).map(withClaudeAutoCompactLimit);

        // Don't cache an empty list: a transient empty (or filtered-to-nothing)
        // response would otherwise clobber the last-known-good models and defeat
        // the fallback below.
        if (models.length > 0) {
          modelCache.write(config.cacheIdentifier, models);
        }
        return models;
      })
      .onFailure((error) => {
        // An offline machine or a DNS miss is the user's network, not a bug.
        if (!isExpectedNetworkError(error)) {
          captureOnce(config, error, captureException);
        }
      })
      .recover((error) => {
        const cached = modelCache.read(config.cacheIdentifier);
        if (cached && shouldUseCachedModels(error)) {
          return Result.ok(cached);
        }
        return Result.error(error);
      })
      // Last, so a list kept from an earlier fetch reads what is served today.
      .map((models) => models.map(withServedImageInput))
  );
}

// Once per provider and message, so a catalog that keeps serving the same bad
// entry is reported the first time rather than on every refetch.
function captureOnce(
  config: AIGatewayProviderConfig.Type,
  error: Error,
  captureException: CaptureExceptionFunction,
) {
  const captureKey = getCaptureKey(config, error);
  if (!capturedErrors.has(captureKey)) {
    capturedErrors.add(captureKey);
    captureException(error);
  }
}

function getCaptureKey(config: AIGatewayProviderConfig.Type, error: Error) {
  return `${config.type}:${config.id}:${error.message}`;
}

// Statuses that describe the provider's moment, not our request: the
// last-known-good cache is a better answer than an empty list. Auth and
// not-found statuses stay loud because a bad key or URL needs the user.
function isTransientHttpStatus(status: number) {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

/**
 * The models this build can represent, dropping any it cannot.
 *
 * A list is validated as a whole where it leaves for the renderer, so one entry
 * carrying a field that fails the model schema takes every other model in the
 * response with it: the app then reports having no models at all, for a catalog
 * that was almost entirely fine. A provider is worth more one model short than
 * empty, so the entry is dropped here, where the failure can still name itself.
 */
function representableModels(
  models: AIGatewayModel.Type[],
  config: AIGatewayProviderConfig.Type,
  captureException: CaptureExceptionFunction,
) {
  return models.filter((model) => {
    const parsed = AIGatewayModel.Schema.safeParse(model);
    if (!parsed.success) {
      captureOnce(
        config,
        new TypedError.Parse(
          `Dropped ${model.providerId} from ${config.type}: ${z.prettifyError(parsed.error)}`,
        ),
        captureException,
      );
    }
    return parsed.success;
  });
}

function shouldUseCachedModels(error: Error) {
  let current: unknown = error;

  while (current instanceof Error || current instanceof DOMException) {
    if (current instanceof TypeError) {
      return true;
    }

    if (
      current instanceof TypedError.Fetch &&
      current.status !== undefined &&
      isTransientHttpStatus(current.status)
    ) {
      return true;
    }

    if (
      current.name === "AbortError" ||
      current.name === "TimeoutError" ||
      TRANSIENT_FETCH_ERROR_PATTERN.test(current.message)
    ) {
      return true;
    }

    current = "cause" in current ? current.cause : undefined;
  }

  return false;
}
