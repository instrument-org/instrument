import { logger } from "@/electron-main/lib/electron-logger";
import { type MediaModelCache } from "@instrument-org/ai-gateway";
import { defineStore } from "@/electron-main/stores/store";
import { z } from "zod";

/**
 * The image or video models a connection lists that are read from a catalog
 * (OpenRouter's), kept app-global as the chat models' cache is, to serve the
 * last list when the catalog is slow or unreachable.
 */
export function mediaModelCache<Model>({
  model,
  name,
}: {
  model: z.ZodType<Model>;
  /** The file, without its extension. */
  name: string;
}): MediaModelCache<Model> {
  const StoreSchema = z.object({
    // Keyed by provider `cacheIdentifier`. A corrupt entry falls back to [],
    // which read() treats as cold.
    models: z.record(z.string(), z.array(model).catch([])).default({}),
  });

  const opened = defineStore(() => ({
    isCache: true,
    name,
    schema: StoreSchema,
  }));

  // The list last written per connection in this process, so an unchanged
  // one is not written again on every listing.
  const lastWritten = new Map<string, string>();

  return {
    read(cacheIdentifier) {
      const models = opened().get("models")[cacheIdentifier];
      return models && models.length > 0 ? models : undefined;
    },
    write(cacheIdentifier, models) {
      try {
        const serialized = JSON.stringify(models);
        if (lastWritten.get(cacheIdentifier) === serialized) {
          return;
        }
        opened().set("models", {
          ...opened().get("models"),
          [cacheIdentifier]: models,
        });
        lastWritten.set(cacheIdentifier, serialized);
      } catch (error) {
        logger.error(`Failed to write ${name}`, error);
      }
    },
  };
}
