import { logger } from "@/electron-main/lib/electron-logger";
import {
  AIGatewayImageModel,
  type ImageModelCache,
} from "@instrument-org/ai-gateway";
import Store from "@/electron-main/stores/store";
import { z } from "zod";

// The image models a connection lists that are read from a catalog
// (OpenRouter's), kept app-global as the chat models' cache is, to serve the
// last list when the catalog is slow or unreachable.
const ImageModelCacheStoreSchema = z.object({
  // Keyed by provider `cacheIdentifier`. A corrupt entry falls back to [],
  // which read() treats as cold.
  models: z
    .record(z.string(), AIGatewayImageModel.Schema.array().catch([]))
    .default({}),
});

type ImageModelCacheStore = z.output<typeof ImageModelCacheStoreSchema>;

let STORE: null | Store<ImageModelCacheStore> = null;

function getImageModelCacheStore(): Store<ImageModelCacheStore> {
  if (STORE === null) {
    const defaults = ImageModelCacheStoreSchema.parse({});
    STORE = new Store<ImageModelCacheStore>({
      defaults,
      deserialize: (value) => {
        // A disposable cache: anything unreadable is cold.
        try {
          const parsed = ImageModelCacheStoreSchema.safeParse(
            JSON.parse(value),
          );
          if (parsed.success) {
            return parsed.data;
          }
          logger.error("Failed to parse image model cache", parsed.error);
        } catch (error) {
          logger.error("Failed to read image model cache", error);
        }
        return defaults;
      },
      name: "image-model-cache",
    });
  }
  return STORE;
}

// The list last written per connection in this process, so an unchanged
// one is not written again on every listing.
const lastWritten = new Map<string, string>();

export const diskImageModelCache: ImageModelCache = {
  read(cacheIdentifier) {
    const models = getImageModelCacheStore().get("models")[cacheIdentifier];
    return models && models.length > 0 ? models : undefined;
  },
  write(cacheIdentifier, models) {
    try {
      const serialized = JSON.stringify(models);
      if (lastWritten.get(cacheIdentifier) === serialized) {
        return;
      }
      const store = getImageModelCacheStore();
      store.set("models", {
        ...store.get("models"),
        [cacheIdentifier]: models,
      });
      lastWritten.set(cacheIdentifier, serialized);
    } catch (error) {
      logger.error("Failed to write image model cache", error);
    }
  },
};
