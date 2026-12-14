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

/** llama.cpp's `llama-server`, also behind Jan and LocalAI. */
const LlamaCppPropsSchema = z.object({
  default_generation_settings: z.object({ n_ctx: z.number().int().positive() }),
});

/** LM Studio's own API: the window each loaded model was loaded with. */
const LMStudioModelsSchema = z.object({
  data: z.array(
    z.object({
      loaded_context_length: z.number().int().positive().optional(),
      type: z.string().optional(),
    }),
  ),
});

/** Ollama: the window each running model was loaded with. */
const OllamaRunningSchema = z.object({
  models: z.array(
    z.object({ context_length: z.number().int().positive().optional() }),
  ),
});

const PROBES = [
  {
    path: "/props",
    read: (body: unknown) => {
      const parsed = LlamaCppPropsSchema.safeParse(body);
      return parsed.success
        ? [parsed.data.default_generation_settings.n_ctx]
        : [];
    },
  },
  {
    path: "/api/v0/models",
    read: (body: unknown) => {
      const parsed = LMStudioModelsSchema.safeParse(body);
      return parsed.success
        ? parsed.data.data.flatMap((model) =>
            model.type !== "embeddings" &&
            model.loaded_context_length !== undefined
              ? [model.loaded_context_length]
              : [],
          )
        : [];
    },
  },
  {
    path: "/api/ps",
    read: (body: unknown) => {
      const parsed = OllamaRunningSchema.safeParse(body);
      return parsed.success
        ? parsed.data.models.flatMap((model) =>
            model.context_length === undefined ? [] : [model.context_length],
          )
        : [];
    },
  },
] as const;

/**
 * The smallest context window a local server says a loaded model has, when it
 * says. Each server reports it at an address of its own, outside the OpenAI
 * API, so every one is asked and whichever answers is read. Undefined when
 * none does, or when no model is loaded yet.
 */
export async function fetchLocalContextLength(
  config: Pick<AIGatewayProviderConfig.Type, "apiKey" | "baseURL" | "type">,
): Promise<number | undefined> {
  const root = baseURLWithDefault(config)
    .replace(/\/+$/, "")
    .replace(/\/v1$/, "");
  const headers = new Headers();
  setProviderAuthHeaders(headers, config);

  const lengths = await Promise.all(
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
  const reported = lengths.flat();
  return reported.length > 0 ? Math.min(...reported) : undefined;
}
