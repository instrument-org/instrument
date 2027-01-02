import {
  type AIProviderType,
  APP_NAME,
  APP_URL,
  OUR_MODELS,
} from "@instrument-org/shared";
import { objectify } from "radashi";

import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import {
  type ProviderMetadata,
  type ProviderMetadataInput,
  ProviderMetadataSchema,
} from "../../schemas/provider-metadata";

const PROVIDER_METADATA = {
  anthropic: {
    api: {
      billingURL: "https://platform.claude.com/spending/billing",
      defaultBaseURL: "https://api.anthropic.com",
      keyFormat: "sk-ant-",
      keyURL: "https://platform.claude.com/settings/keys",
    },
    description: "Claude models from Anthropic",
    name: "Anthropic",
    quirks: { supportsMultipartToolResults: true },
    tags: ["webSearch"],
    type: "anthropic",
    url: "https://anthropic.com",
  },
  cerebras: {
    api: {
      defaultBaseURL: "https://api.cerebras.ai/v1",
      keyFormat: "csk-",
      keyURL: "https://cloud.cerebras.ai",
    },
    description: "Open models on Cerebras, like gpt-oss and Qwen",
    name: "Cerebras",
    type: "cerebras",
    url: "https://www.cerebras.ai",
  },
  "chatgpt-account": {
    api: {
      defaultBaseURL: "https://api.openai.com",
    },
    // Added by signing in with ChatGPT, never with a key.
    canAddManually: false,
    description: "GPT models on your ChatGPT Plus or Pro subscription",
    name: "ChatGPT",
    quirks: { supportsMultipartToolResults: true },
    // The plan's route takes OpenAI's hosted `web_search` tool; it refuses
    // image generation.
    tags: ["webSearch"],
    type: "chatgpt-account",
    url: "https://chatgpt.com",
  },
  "claude-account": {
    api: {
      defaultBaseURL: "",
    },
    // Added by signing in through Instrument's copy of Claude Code, never with a key.
    canAddManually: false,
    description: "Claude models on your paid Claude plan",
    name: "Claude",
    quirks: { supportsMultipartToolResults: true },
    // Searches with Claude Code's own WebSearch, run on Anthropic's side.
    tags: ["webSearch"],
    type: "claude-account",
    url: "https://claude.ai",
  },
  deepinfra: {
    api: {
      billingURL: "https://deepinfra.com/dash/billing",
      defaultBaseURL: "https://api.deepinfra.com/v1",
      keyURL: "https://deepinfra.com/dash/api_keys",
    },
    description: "Open models on DeepInfra",
    name: "DeepInfra",
    tags: ["imageGeneration"],
    type: "deepinfra",
    url: "https://deepinfra.com",
  },
  deepseek: {
    api: {
      billingURL: "https://platform.deepseek.com/usage",
      defaultBaseURL: "https://api.deepseek.com/v1",
      keyFormat: "sk-",
      keyURL: "https://platform.deepseek.com/api_keys",
    },
    description: "DeepSeek models",
    name: "DeepSeek",
    type: "deepseek",
    url: "https://deepseek.com",
  },
  fireworks: {
    api: {
      billingURL: "https://app.fireworks.ai/account/billing",
      defaultBaseURL: "https://api.fireworks.ai/inference/v1",
      keyFormat: "fw_",
      keyURL: "https://app.fireworks.ai/settings/users/api-keys",
    },
    description: "Open models on Fireworks",
    name: "Fireworks AI",
    tags: ["imageGeneration"],
    type: "fireworks",
    url: "https://fireworks.ai",
  },
  google: {
    api: {
      billingURL: "https://aistudio.google.com/billing",
      defaultBaseURL: "https://generativelanguage.googleapis.com/v1beta",
      keyFormat: "AI",
      keyURL: "https://aistudio.google.com/api-keys",
    },
    description: "Google AI Studio with Gemini and other models",
    name: "Google",
    quirks: { supportsMultipartToolResults: true },
    tags: ["imageGeneration", "videoGeneration", "webSearch"],
    type: "google",
    url: "https://ai.google.dev/gemini-api/docs",
  },
  "grok-account": {
    api: {
      defaultBaseURL: "https://api.x.ai/v1",
    },
    // Added by signing in with a Grok or X account, never with a key.
    canAddManually: false,
    description: "Grok models through your own paid Grok or X subscription",
    name: "Grok",
    // Searches with xAI's hosted `web_search` and `x_search` tools, and draws
    // with Grok Imagine.
    quirks: { supportsMultipartToolResults: true },
    tags: ["imageGeneration", "videoGeneration", "webSearch"],
    type: "grok-account",
    url: "https://grok.com",
  },
  groq: {
    api: {
      billingURL: "https://console.groq.com/settings/billing",
      defaultBaseURL: "https://api.groq.com/openai/v1",
      keyFormat: "gsk_",
      keyURL: "https://console.groq.com/keys",
    },
    description: "Open models on Groq",
    name: "Groq",
    type: "groq",
    url: "https://groq.com",
  },
  huggingface: {
    api: {
      billingURL: "https://huggingface.co/settings/billing",
      defaultBaseURL: "https://router.huggingface.co/v1",
      keyURL: "https://huggingface.co/settings/tokens",
    },
    description: "Open models on Hugging Face",
    name: "Hugging Face Inference",
    type: "huggingface",
    url: "https://huggingface.co",
  },
  jan: {
    api: {
      defaultBaseURL: "http://localhost:1337/v1",
    },
    description: "Local models in Jan",
    name: "Jan.ai",
    requiresAPIKey: false,
    type: "jan",
    url: "https://jan.ai",
  },
  lmstudio: {
    api: {
      defaultBaseURL: "http://localhost:1234/v1",
    },
    description: "Local models in LM Studio",
    name: "LM Studio",
    requiresAPIKey: false,
    type: "lmstudio",
    url: "https://lmstudio.ai",
  },
  localai: {
    api: {
      defaultBaseURL: "http://localhost:8080/v1",
    },
    description: "Local models in LocalAI",
    name: "LocalAI",
    requiresAPIKey: false,
    type: "localai",
    url: "https://localai.io",
  },
  minimax: {
    api: {
      billingURL: "https://platform.minimax.io/user-center/payment/balance",
      defaultBaseURL: "https://api.minimax.io/v1",
      keyFormat: "sk-api-",
      keyURL: "https://platform.minimax.io/console/access",
    },
    description: "MiniMax AI models",
    name: "MiniMax",
    type: "minimax",
    url: "https://minimax.com",
  },
  mistral: {
    api: {
      billingURL: "https://admin.mistral.ai/organization/billing",
      defaultBaseURL: "https://api.mistral.ai/v1",
      keyURL: "https://console.mistral.ai/home?profile_dialog=api-keys",
    },
    description: "Mistral models",
    name: "Mistral AI",
    type: "mistral",
    url: "https://mistral.ai",
  },
  novita: {
    api: {
      billingURL: "https://novita.ai/billing",
      defaultBaseURL: "https://api.novita.ai/openai/v1",
      keyURL: "https://novita.ai/settings/key-management",
    },
    description: "Open models on Novita",
    name: "Novita AI",
    type: "novita",
    url: "https://novita.ai",
  },
  ollama: {
    api: {
      defaultBaseURL: "http://localhost:11434",
    },
    description: "Run local models on your own machine",
    name: "Ollama",
    requiresAPIKey: false,
    type: "ollama",
    url: "https://docs.ollama.com",
  },
  openai: {
    api: {
      billingURL:
        "https://platform.openai.com/settings/organization/billing/overview",
      defaultBaseURL: "https://api.openai.com",
      keyFormat: "sk-",
      keyURL: "https://platform.openai.com/api-keys",
    },
    description: "GPT and reasoning models from OpenAI",
    name: "OpenAI",
    quirks: { supportsMultipartToolResults: true },
    tags: ["imageGeneration", "webSearch"],
    type: "openai",
    url: "https://openai.com",
  },
  "openai-compatible": {
    api: {
      defaultBaseURL: "",
    },
    description: "Add your own custom OpenAI-compatible provider",
    name: "Custom OpenAI-Compatible Provider",
    type: "openai-compatible",
    url: "",
  },
  "opencode-go": {
    api: {
      defaultBaseURL: "https://opencode.ai/zen/go",
      keyURL: "https://opencode.ai/auth",
    },
    description:
      "Open coding models like GLM, Kimi, and Qwen on a subscription",
    name: "OpenCode Go",
    type: "opencode-go",
    url: "https://opencode.ai/go",
  },
  "opencode-zen": {
    api: {
      billingURL: "https://opencode.ai/auth",
      defaultBaseURL: "https://opencode.ai/zen",
      keyURL: "https://opencode.ai/auth",
    },
    description:
      "Pay-as-you-go coding models from OpenCode, Claude and GPT included",
    name: "OpenCode Zen",
    type: "opencode-zen",
    url: "https://opencode.ai/zen",
  },
  openrouter: {
    api: {
      billingURL: "https://openrouter.ai/settings/credits",
      defaultBaseURL: "https://openrouter.ai/api",
      keyFormat: "sk-or-",
      keyURL: "https://openrouter.ai/settings/keys",
    },
    description: "Models from many providers",
    name: "OpenRouter",
    quirks: { supportsMultipartToolResults: true },
    tags: ["imageGeneration", "videoGeneration", "webSearch"],
    type: "openrouter",
    url: "https://openrouter.ai",
  },
  [OUR_MODELS.providerType]: {
    api: {
      defaultBaseURL: "not-used",
    },
    canAddManually: false,
    description: `AI access for ${APP_NAME} accounts.`,
    name: APP_NAME,
    // Served by OpenRouter, so it inherits OpenRouter's capabilities.
    quirks: { supportsMultipartToolResults: true },
    tags: ["imageGeneration", "webSearch"],
    type: OUR_MODELS.providerType,
    url: APP_URL,
  },
  together: {
    api: {
      billingURL: "https://api.together.ai/settings/billing",
      defaultBaseURL: "https://api.together.xyz/v1",
      keyURL: "https://api.together.ai/settings/projects/~current/api-keys",
    },
    description: "Open models on Together",
    name: "Together AI",
    // Together took its last image models off serverless on 2026-12-18.
    tags: [],
    type: "together",
    url: "https://www.together.ai",
  },
  vercel: {
    api: {
      billingURL: `https://vercel.com/d?to=${encodeURIComponent(`/[team]/~/ai-gateway`)}&title=${encodeURIComponent("View Your Balance")}`,
      defaultBaseURL: "https://ai-gateway.vercel.sh",
      keyFormat: "vck_",
      keyURL: `https://vercel.com/d?to=${encodeURIComponent(`/[team]/~/ai-gateway/api-keys`)}&title=${encodeURIComponent("Get an API Key")}`,
    },
    description: "Models from many providers",
    name: "Vercel AI Gateway",
    tags: ["imageGeneration", "videoGeneration", "webSearch"],
    type: "vercel",
    url: "https://vercel.com/ai-gateway",
  },
  "x-ai": {
    api: {
      billingURL: "https://console.x.ai/team/default/billing",
      defaultBaseURL: "https://api.x.ai/v1",
      keyFormat: "xai-",
      keyURL: "https://console.x.ai/team/default/api-keys",
    },
    description: "Grok models from xAI",
    name: "xAI Grok",
    quirks: { supportsMultipartToolResults: true },
    tags: ["imageGeneration", "videoGeneration", "webSearch"],
    type: "x-ai",
    url: "https://x.ai",
  },
  "z-ai": {
    api: {
      billingURL: "https://z.ai/manage-apikey/billing",
      defaultBaseURL: "https://api.z.ai/api/coding/paas/v4",
      keyURL: "https://z.ai/manage-apikey/apikey-list",
    },
    description: "GLM Coding Plan for AI-assisted development",
    name: "Z.ai GLM Coding Plan",
    type: "z-ai",
    url: "https://z.ai/subscribe",
  },
} as const satisfies Record<AIProviderType, ProviderMetadataInput>;

/** The kinds of connection whose metadata has a tag. */
type ProviderTypeTagged<Tag extends string> = {
  [K in keyof typeof PROVIDER_METADATA]: (typeof PROVIDER_METADATA)[K] extends {
    tags: infer Tags extends readonly string[];
  }
    ? Tag extends Tags[number]
      ? K
      : never
    : never;
}[keyof typeof PROVIDER_METADATA];

export type ImageGenerationProviderType = ProviderTypeTagged<"imageGeneration">;
export type VideoGenerationProviderType = ProviderTypeTagged<"videoGeneration">;
export type WebSearchProviderType = ProviderTypeTagged<"webSearch">;

/** Whether a kind of connection makes images. */
export function makesImages(
  providerType: AIProviderType,
): providerType is ImageGenerationProviderType {
  return getProviderMetadata(providerType).tags.includes("imageGeneration");
}

/** Whether a kind of connection makes video. */
export function makesVideo(
  providerType: AIProviderType,
): providerType is VideoGenerationProviderType {
  return getProviderMetadata(providerType).tags.includes("videoGeneration");
}

export function filterWebSearchConfigs(
  configs: AIGatewayProviderConfig.Type[],
): (AIGatewayProviderConfig.Type & { type: WebSearchProviderType })[] {
  return configs.filter(
    (c): c is AIGatewayProviderConfig.Type & { type: WebSearchProviderType } =>
      getProviderMetadata(c.type).tags.includes("webSearch"),
  );
}

const PARSED_PROVIDER_METADATA_BY_TYPE = objectify(
  Object.values(PROVIDER_METADATA).map((metadata) =>
    ProviderMetadataSchema.parse(metadata),
  ),
  (metadata) => metadata.type,
);

export function getAllProviderMetadata(): ProviderMetadata[] {
  return Object.values(PARSED_PROVIDER_METADATA_BY_TYPE);
}

export function getProviderMetadata(providerType: AIProviderType) {
  return PARSED_PROVIDER_METADATA_BY_TYPE[providerType];
}
