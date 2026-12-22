import { type AsyncResult, Result } from "typescript-result";

import { type AIGatewayProviderConfig } from "../schemas/provider-config";
import { TypedError } from "./errors";
import { keyErrorMessage } from "./key-error-message";
import { fetchAnthropicModels } from "./fetch-models/anthropic";
import { fetchGoogleModels } from "./fetch-models/google";
import { fetchOpenAIModels } from "./fetch-models/openai";
import { fetchOpenAICompatibleModels } from "./fetch-models/openai-compatible";
import { isWorkersAiProviderConfig } from "./fetch-models/parse-workers-ai-base-url";
import { verifyWorkersAiApiKey } from "./fetch-models/workers-ai";
import { verifyOpenCodeApiKey } from "./opencode";
import { baseURLWithDefault } from "./providers/base-url-with-default";
import { fetchCredits } from "./providers/fetch-credits";
import { getProviderMetadata } from "./providers/metadata";

type VerifyConfig = Pick<
  AIGatewayProviderConfig.Type,
  "apiKey" | "baseURL" | "type"
>;

export function verifyAPIKey(
  config: VerifyConfig,
): AsyncResult<boolean, TypedError.VerificationFailed> {
  const metadata = getProviderMetadata(config.type);
  const baseURL = baseURLWithDefault(config);

  if (!baseURL) {
    return Result.fromAsync(() =>
      Promise.resolve(
        Result.error(
          new TypedError.VerificationFailed(
            `Please enter a base URL for ${metadata.name}`,
          ),
        ),
      ),
    );
  }

  if (isWorkersAiProviderConfig(config)) {
    return Result.fromAsync(async () => {
      const result = await verifyWorkersAiApiKey(config);
      if (result.ok) {
        return Result.ok(true);
      }
      return Result.error(
        new TypedError.VerificationFailed(
          keyErrorMessage(config.type, result.error),
          {
            cause: result.error,
          },
        ),
      );
    });
  }

  switch (config.type) {
    case "jan":
    case "lmstudio":
    case "localai":
    case "ollama": {
      return verifyWithModelsEndpoint({
        config,
        errorMessage: () => `${metadata.name} doesn’t appear to be running`,
      });
    }

    case "opencode-go":
    case "opencode-zen": {
      return verifyOpenCodeApiKey({ ...config, type: config.type }, baseURL);
    }

    case "openrouter": {
      return Result.fromAsync(async () => {
        const result = await fetchCredits(config);
        if (result.ok) {
          return Result.ok(true);
        }
        return Result.error(
          new TypedError.VerificationFailed(
            keyErrorMessage(config.type, result.error),
            { cause: result.error },
          ),
        );
      });
    }

    default: {
      return verifyWithModelsEndpoint({
        config,
        errorMessage: (error) => keyErrorMessage(config.type, error),
      });
    }
  }
}

function verifyWithModelsEndpoint({
  config,
  errorMessage,
}: {
  config: VerifyConfig;
  errorMessage: (error: Error) => string;
}): AsyncResult<boolean, TypedError.VerificationFailed> {
  return Result.fromAsync(async () => {
    let result;
    switch (config.type) {
      case "anthropic": {
        result = await fetchAnthropicModels(config, { cache: false });
        break;
      }
      case "google": {
        result = await fetchGoogleModels(config, { cache: false });
        break;
      }
      case "openai": {
        result = await fetchOpenAIModels(config, { cache: false });
        break;
      }
      default: {
        result = await fetchOpenAICompatibleModels(config, { cache: false });
        break;
      }
    }

    if (result.ok) {
      return Result.ok(true);
    }
    return Result.error(
      new TypedError.VerificationFailed(errorMessage(result.error), {
        cause: result.error,
      }),
    );
  });
}
