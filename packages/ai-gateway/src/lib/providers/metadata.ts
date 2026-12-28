import {
  addRef,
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
      defaultBaseURL: "https://api.anthropic.com",
      keyFormat: "sk-ant-",
      keyURL: addRef("https://platform.claude.com/settings/keys"),
    },
    description: "Claude models from Anthropic",
    name: "Anthropic",
    quirks: { supportsMultipartToolResults: true },
    tags: ["webSearch"],
    type: "anthropic",
    url: addRef("https://anthropic.com"),
  },
  cerebras: {
    api: {
      defaultBaseURL: "https://api.cerebras.ai/v1",
      keyFormat: "csk-",
      keyURL: addRef("https://cloud.cerebras.ai"),
    },
    description: "Ultra-fast inference with open models like gpt-oss and Qwen",
    name: "Cerebras",
    type: "cerebras",
    url: addRef("https://www.cerebras.ai"),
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
    url: addRef("https://chatgpt.com"),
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
    url: addRef("https://claude.ai"),
  },
  deepinfra: {
    api: {
      defaultBaseURL: "https://api.deepinfra.com/v1",
      keyURL: addRef("https://deepinfra.com/dash/api_keys"),
    },
    description:
      "Cloud platform for running large AI models with flexible pricing",
    name: "DeepInfra",
    tags: ["imageGeneration"],
    type: "deepinfra",
    url: addRef("https://deepinfra.com"),
  },
  deepseek: {
    api: {
      defaultBaseURL: "https://api.deepseek.com/v1",
      keyFormat: "sk-",
      keyURL: addRef("https://platform.deepseek.com/api_keys"),
    },
    description:
      "Advanced reasoning models with strong coding and mathematical capabilities",
    name: "DeepSeek",
    type: "deepseek",
    url: addRef("https://deepseek.com"),
  },
  fireworks: {
    api: {
      defaultBaseURL: "https://api.fireworks.ai/inference/v1",
      keyFormat: "fw_",
      keyURL: addRef("https://app.fireworks.ai/settings/users/api-keys"),
    },
    description:
      "High-speed multimodal AI inference with advanced FireAttention technology",
    name: "Fireworks AI",
    tags: ["imageGeneration"],
    type: "fireworks",
    url: addRef("https://fireworks.ai"),
  },
  google: {
    api: {
      defaultBaseURL: "https://generativelanguage.googleapis.com/v1beta",
      keyFormat: "AI",
      keyURL: addRef("https://aistudio.google.com/api-keys"),
    },
    description: "Google AI Studio with Gemini and other models",
    name: "Google",
    quirks: { supportsMultipartToolResults: true },
    tags: ["imageGeneration", "videoGeneration", "webSearch"],
    type: "google",
    url: addRef("https://ai.google.dev/gemini-api/docs"),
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
    url: addRef("https://grok.com"),
  },
  groq: {
    api: {
      defaultBaseURL: "https://api.groq.com/openai/v1",
      keyFormat: "gsk_",
      keyURL: addRef("https://console.groq.com/keys"),
    },
    description:
      "Ultra-fast AI inference powered by custom LPU hardware designed for speed",
    name: "Groq",
    type: "groq",
    url: addRef("https://groq.com"),
  },
  huggingface: {
    api: {
      defaultBaseURL: "https://router.huggingface.co/v1",
      keyURL: addRef("https://huggingface.co/settings/tokens"),
    },
    description:
      "Community-driven platform with thousands of open-source AI models",
    name: "Hugging Face Inference",
    type: "huggingface",
    url: addRef("https://huggingface.co"),
  },
  jan: {
    api: {
      defaultBaseURL: "http://localhost:1337/v1",
    },
    description:
      "Open-source offline ChatGPT alternative with 70+ models and customizable inference",
    name: "Jan.ai",
    requiresAPIKey: false,
    type: "jan",
    url: addRef("https://jan.ai"),
  },
  lmstudio: {
    api: {
      defaultBaseURL: "http://localhost:1234/v1",
    },
    description:
      "Polished GUI for managing and running local LLMs with built-in chat interface",
    name: "LM Studio",
    requiresAPIKey: false,
    type: "lmstudio",
    url: addRef("https://lmstudio.ai"),
  },
  localai: {
    api: {
      defaultBaseURL: "http://localhost:8080/v1",
    },
    description:
      "Versatile drop-in replacement for OpenAI API supporting multiple architectures",
    name: "LocalAI",
    requiresAPIKey: false,
    type: "localai",
    url: addRef("https://localai.io"),
  },
  minimax: {
    api: {
      defaultBaseURL: "https://api.minimax.io/v1",
      keyFormat: "sk-api-",
      keyURL: addRef("https://platform.minimax.io/console/access"),
    },
    description: "MiniMax AI models",
    name: "MiniMax",
    type: "minimax",
    url: addRef("https://minimax.com"),
  },
  mistral: {
    api: {
      defaultBaseURL: "https://api.mistral.ai/v1",
      keyURL: addRef("https://console.mistral.ai/home?profile_dialog=api-keys"),
    },
    description:
      "European AI provider with models optimized for coding and general tasks",
    name: "Mistral AI",
    type: "mistral",
    url: addRef("https://mistral.ai"),
  },
  novita: {
    api: {
      defaultBaseURL: "https://api.novita.ai/openai/v1",
      keyURL: addRef("https://novita.ai/settings/key-management"),
    },
    description:
      "Affordable serverless GPU platform with access to 200+ AI models",
    name: "Novita AI",
    type: "novita",
    url: addRef("https://novita.ai"),
  },
  ollama: {
    api: {
      defaultBaseURL: "http://localhost:11434",
    },
    description: "Run local models on your own machine",
    name: "Ollama",
    requiresAPIKey: false,
    type: "ollama",
    url: addRef("https://docs.ollama.com"),
  },
  openai: {
    api: {
      defaultBaseURL: "https://api.openai.com",
      keyFormat: "sk-",
      keyURL: addRef("https://platform.openai.com/api-keys"),
    },
    description: "GPT and reasoning models from OpenAI",
    name: "OpenAI",
    quirks: { supportsMultipartToolResults: true },
    tags: ["imageGeneration", "webSearch"],
    type: "openai",
    url: addRef("https://openai.com"),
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
      keyURL: addRef("https://opencode.ai/auth"),
    },
    description:
      "Open coding models like GLM, Kimi, and Qwen on a subscription",
    name: "OpenCode Go",
    type: "opencode-go",
    url: addRef("https://opencode.ai/go"),
  },
  "opencode-zen": {
    api: {
      defaultBaseURL: "https://opencode.ai/zen",
      keyURL: addRef("https://opencode.ai/auth"),
    },
    description:
      "Pay-as-you-go coding models from OpenCode, Claude and GPT included",
    name: "OpenCode Zen",
    type: "opencode-zen",
    url: addRef("https://opencode.ai/zen"),
  },
  openrouter: {
    api: {
      defaultBaseURL: "https://openrouter.ai/api",
      keyFormat: "sk-or-",
      keyURL: addRef("https://openrouter.ai/settings/keys"),
    },
    description: "Access an extensive catalog of models across providers",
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
    url: addRef(APP_URL),
  },
  together: {
    api: {
      defaultBaseURL: "https://api.together.xyz/v1",
      keyURL: addRef(
        "https://api.together.ai/settings/projects/~current/api-keys",
      ),
    },
    description:
      "Access to 200+ open-source AI models with optimized performance at scale",
    name: "Together AI",
    // Together took its last image models off serverless on 2026-12-18.
    tags: [],
    type: "together",
    url: addRef("https://www.together.ai"),
  },
  vercel: {
    api: {
      defaultBaseURL: "https://ai-gateway.vercel.sh",
      keyFormat: "vck_",
      keyURL: `https://vercel.com/d?to=${encodeURIComponent(`/[team]/~/ai-gateway/api-keys`)}&title=${encodeURIComponent("Get an API Key")}`,
    },
    description: "Access hundreds of models across many providers",
    name: "Vercel AI Gateway",
    tags: ["imageGeneration", "videoGeneration", "webSearch"],
    type: "vercel",
    url: addRef("https://vercel.com/ai-gateway"),
  },
  "x-ai": {
    api: {
      defaultBaseURL: "https://api.x.ai/v1",
      keyFormat: "xai-",
      keyURL: addRef("https://console.x.ai/team/default/api-keys"),
    },
    description: "Grok models from xAI",
    name: "xAI Grok",
    quirks: { supportsMultipartToolResults: true },
    tags: ["imageGeneration", "videoGeneration", "webSearch"],
    type: "x-ai",
    url: addRef("https://x.ai"),
  },
  "z-ai": {
    api: {
      defaultBaseURL: "https://api.z.ai/api/coding/paas/v4",
      keyURL: addRef("https://z.ai/manage-apikey/apikey-list"),
    },
    description: "GLM Coding Plan for AI-assisted development",
    name: "Z.ai GLM Coding Plan",
    type: "z-ai",
    url: addRef("https://z.ai/subscribe"),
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
