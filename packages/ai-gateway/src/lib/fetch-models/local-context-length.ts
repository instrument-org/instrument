import ms from "ms";
import { z } from "zod";

import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { baseURLWithDefault } from "../providers/base-url-with-default";
import { setProviderAuthHeaders } from "../providers/set-auth-headers";

/**
 * Tokens of context a chat needs to work in. A chat's first request (system
 * prompt, tool definitions, context message) is about 30,000 tokens before the
 * person has said much, and the rest of the window is what the work has before
 * it rolls over.
 */
export const CHAT_CONTEXT_LENGTH_FLOOR = 65_536;

const PROBE_TIMEOUT = ms("3 seconds");

/** The window one loaded model was loaded with. */
interface LoadedModel {
  contextLength: number;
  /** Absent from a server that runs one model and names none. */
  id?: string;
}

const TokensSchema = z.number().int().positive();

/** llama.cpp's `llama-server`, also behind Jan and LocalAI. */
const LlamaCppPropsSchema = z.object({
  default_generation_settings: z.object({ n_ctx: TokensSchema }),
});

/** LM Studio's own API: the window each loaded model was loaded with. */
const LMStudioModelsSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().optional(),
      loaded_context_length: TokensSchema.optional(),
      type: z.string().optional(),
    }),
  ),
});

/** Ollama: the window each running model was loaded with. */
const OllamaRunningSchema = z.object({
  models: z.array(
    z.object({
      context_length: TokensSchema.optional(),
      name: z.string().optional(),
    }),
  ),
});

/** vLLM and SGLang: the window each served model has, in the model list. */
const VLLMModelsSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().optional(),
      max_model_len: TokensSchema.nullish(),
    }),
  ),
});

const PROBES: { path: string; read: (body: unknown) => LoadedModel[] }[] = [
  {
    path: "/props",
    read: (body) => {
      const parsed = LlamaCppPropsSchema.safeParse(body);
      return parsed.success
        ? [{ contextLength: parsed.data.default_generation_settings.n_ctx }]
        : [];
    },
  },
  {
    path: "/api/v0/models",
    read: (body) =>
      (LMStudioModelsSchema.safeParse(body).data?.data ?? []).flatMap(
        ({ id, loaded_context_length: contextLength, type }) =>
          type === "embeddings" || contextLength === undefined
            ? []
            : [{ contextLength, id }],
      ),
  },
  {
    path: "/api/ps",
    read: (body) =>
      (OllamaRunningSchema.safeParse(body).data?.models ?? []).flatMap(
        ({ context_length: contextLength, name }) =>
          contextLength === undefined ? [] : [{ contextLength, id: name }],
      ),
  },
  {
    path: "/v1/models",
    read: (body) =>
      (VLLMModelsSchema.safeParse(body).data?.data ?? []).flatMap(
        ({ id, max_model_len: contextLength }) =>
          contextLength ? [{ contextLength, id }] : [],
      ),
  },
];

type LocalServerConfig = Pick<
  AIGatewayProviderConfig.Type,
  "apiKey" | "baseURL" | "type"
>;

/**
 * The models a local server says it has loaded, with the window of each. Each
 * server reports it at an address of its own, outside the OpenAI API, so every
 * one is asked and whichever answers is read. Empty when none does, or when no
 * model is loaded yet.
 */
async function fetchLoadedModels(
  config: LocalServerConfig,
): Promise<LoadedModel[]> {
  const root = baseURLWithDefault(config)
    .replace(/\/+$/, "")
    .replace(/\/v1$/, "");
  const headers = new Headers();
  setProviderAuthHeaders(headers, config);

  const loaded = await Promise.all(
    PROBES.map(async ({ path, read }) => {
      try {
        const response = await fetch(`${root}${path}`, {
          headers,
          signal: AbortSignal.timeout(PROBE_TIMEOUT),
        });
        return response.ok ? read(await response.json()) : [];
      } catch {
        return [];
      }
    }),
  );
  return loaded.flat();
}

/** The smallest context window a local server says a loaded model has. */
export async function fetchLocalContextLength(
  config: LocalServerConfig,
): Promise<number | undefined> {
  const loaded = await fetchLoadedModels(config);
  return loaded.length > 0
    ? Math.min(...loaded.map(({ contextLength }) => contextLength))
    : undefined;
}

/**
 * The window a local server says it loaded `modelId` with: the entry of that
 * name, else the one from a server that runs a single model and names none.
 */
export async function fetchModelContextLength(
  config: LocalServerConfig,
  modelId: string,
): Promise<number | undefined> {
  const loaded = await fetchLoadedModels(config);
  return (
    loaded.find(({ id }) => id === modelId) ??
    loaded.find(({ id }) => id === undefined)
  )?.contextLength;
}
