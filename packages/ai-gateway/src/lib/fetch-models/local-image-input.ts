import { z } from "zod";

import { askLocalServer, type LocalServerConfig } from "./ask-local-server";
import { arrayOfFitting } from "./read-models";

/** Ollama's installed models, with what each can do in versions that say. */
const OllamaTagsSchema = z.object({
  models: arrayOfFitting(
    z.object({
      capabilities: z.array(z.string()).optional(),
      name: z.string(),
    }),
  ),
});

/** LM Studio's own list: a model that sees is a `vlm`, one that does not an `llm`. */
const LMStudioModelsSchema = z.object({
  data: arrayOfFitting(
    z.object({ id: z.string(), type: z.string().optional() }),
  ),
});

/**
 * Whether each model on a local server reads images, by id, where the server
 * says. Its OpenAI-shaped list leaves it out, and it matters most here: Ollama
 * takes an image for a model with no vision rather than refusing it.
 */
export async function fetchLocalImageInput(
  config: LocalServerConfig,
): Promise<Map<string, boolean>> {
  const [ollama, lmStudio] = await Promise.all([
    askLocalServer(config, "/api/tags"),
    askLocalServer(config, "/api/v0/models"),
  ]);
  const reads = new Map<string, boolean>();
  for (const { capabilities, name } of OllamaTagsSchema.safeParse(ollama).data
    ?.models ?? []) {
    if (capabilities) {
      reads.set(name, capabilities.includes("vision"));
    }
  }
  for (const { id, type } of LMStudioModelsSchema.safeParse(lmStudio).data
    ?.data ?? []) {
    if (type === "vlm" || type === "llm") {
      reads.set(id, type === "vlm");
    }
  }
  return reads;
}
