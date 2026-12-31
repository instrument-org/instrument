import { OUR_PROVIDER_CONFIG } from "@instrument-org/shared";

import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { SlashPrefixedPathSchema } from "../../schemas/slash-prefixed-path";
import { baseURLWithDefault } from "./base-url-with-default";
import { openAICompatibleURL } from "./openai-compatible-url";

// If needed, modifies the default base URL to point at the provider's own API
export function apiURL({
  config,
  path,
}: {
  config: Pick<AIGatewayProviderConfig.Type, "baseURL" | "type">;
  path: `/${string}`;
}) {
  const baseURL = baseURLWithDefault(config);
  switch (config.type) {
    case "anthropic": {
      // If missing a /v1, add it (Anthropic SDK expects no /v1 but AI SDK does)
      const finalPath = path.startsWith("/v1") ? path : `/v1${path}`;
      return `${baseURL}${finalPath}`;
    }
    case "chatgpt-account":
    case "openai":
    case "opencode-go":
    case "opencode-zen":
    case "openrouter":
    case OUR_PROVIDER_CONFIG.type: {
      return `${baseURL}/v1${path}`;
    }
    case "google": {
      let adjustedPath = path;
      // Google's SDK adds a /v1beta prefix to the path, Vercel's SDK does not.
      if (path.startsWith("/v1beta")) {
        adjustedPath = SlashPrefixedPathSchema.parse(
          path.replace("/v1beta", ""),
        );
      }
      return `${baseURL}${adjustedPath}`;
    }

    // The root the key check and the model list use.
    case "jan":
    case "lmstudio":
    case "localai":
    case "openai-compatible": {
      return openAICompatibleURL({ config, path });
    }

    case "minimax": {
      // Models are listed on MiniMax's OpenAI-compatible API, and replies come
      // from the Anthropic-compatible one beside it, which keeps a model's
      // thinking between tool calls.
      if (path.startsWith("/messages")) {
        return `${baseURL.replace(/\/v1$/, "")}/anthropic/v1${path}`;
      }
      return `${baseURL}${path}`;
    }

    case "ollama": {
      // Chats use Ollama's own API, beside the OpenAI-compatible one that an
      // address ending in /v1 names.
      return `${baseURL.replace(/\/v1$/, "")}${path}`;
    }

    case "vercel": {
      // The gateway answers in the stream protocol its path names, so the
      // version follows @ai-sdk/gateway's own default base URL. An older one
      // streams usage and finish reasons in a shape the SDK cannot read.
      return `${baseURL}/v4/ai${path}`;
    }

    case "cerebras":
    case "claude-account":
    case "deepinfra":
    case "deepseek":
    case "fireworks":
    case "grok-account":
    case "groq":
    case "huggingface":
    case "mistral":
    case "novita":
    case "together":
    case "x-ai":
    case "z-ai": {
      return `${baseURL}${path}`;
    }
  }
}
