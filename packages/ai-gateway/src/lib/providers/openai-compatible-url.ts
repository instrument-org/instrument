import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { baseURLWithDefault } from "./base-url-with-default";

// Special cases here are for providers that have their own API that expects a
// different path than the OpenAI API compatible path or don't use a standard
// OpenAI API compatible path.
export function openAICompatibleURL({
  config,
  path,
}: {
  config: Pick<AIGatewayProviderConfig.Type, "baseURL" | "type">;
  path: `/${string}`;
}) {
  const baseURL = baseURLWithDefault(config);
  switch (config.type) {
    case "google": {
      return `${baseURL}/openai${path}`;
    }
    case "z-ai": {
      return `${baseURL}${path}`;
    }
    case "anthropic":
    case "cerebras":
    case "chatgpt-account":
    case "claude-account":
    case "deepinfra":
    case "deepseek":
    case "fireworks":
    case "grok-account":
    case "groq":
    case "huggingface":
    case "instrument":
    case "jan":
    case "lmstudio":
    case "localai":
    case "minimax":
    case "mistral":
    case "novita":
    case "ollama":
    case "openai":
    case "openai-compatible":
    case "opencode-go":
    case "opencode-zen":
    case "openrouter":
    case "together":
    case "vercel":
    case "x-ai": {
      if (baseURL.endsWith("/v1")) {
        return `${baseURL}${path}`;
      }
      return `${baseURL}/v1${path}`;
    }
  }
}
