import fs from "node:fs/promises";
import path from "node:path";

import { logger } from "@/electron-main/lib/electron-logger";
import { AIGatewayModel } from "@instrument-org/ai-gateway/electron";
import { app } from "electron";
import { z } from "zod";

/**
 * The chat models' cache as main reads it: `model-cache.json` in the
 * computer's folder, which the workspace's host process alone writes
 * (`model-caches.ts` in the workspace package). Main only reads it, for
 * the list a window shows until the host answers.
 */
const ModelCacheFileSchema = z.object({
  // Keyed by provider `cacheIdentifier`. A corrupt entry is cold.
  models: z
    .record(z.string(), AIGatewayModel.Schema.array().catch([]))
    .catch({})
    .default({}),
});

/** Each connection's chat models as last listed, by `cacheIdentifier`; none where the file is missing or unreadable. */
async function readModelCache(): Promise<
  Record<string, AIGatewayModel.Type[]>
> {
  const file = path.join(app.getPath("userData"), "model-cache.json");
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
    // oxlint-disable-next-line studio/no-read-error-as-missing -- a stand-in list main never writes back; the host's list follows
  } catch {
    return {};
  }
  try {
    const parsed = ModelCacheFileSchema.safeParse(JSON.parse(text));
    if (parsed.success) {
      return parsed.data.models;
    }
    logger.error("Failed to parse model cache", parsed.error);
  } catch (error) {
    logger.error("Failed to read model cache", error);
  }
  return {};
}

/**
 * Each of `cacheIdentifiers`' chat models as last listed, empty lists left
 * out: an empty list is a cold cache.
 */
export async function cachedModelsOf(
  cacheIdentifiers: readonly string[],
): Promise<AIGatewayModel.Type[]> {
  const lists = await readModelCache();
  return cacheIdentifiers.flatMap((cacheIdentifier) =>
    Object.hasOwn(lists, cacheIdentifier) ? (lists[cacheIdentifier] ?? []) : [],
  );
}
