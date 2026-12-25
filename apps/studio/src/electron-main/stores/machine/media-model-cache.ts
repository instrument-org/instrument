import { logger } from "@/electron-main/lib/electron-logger";
import { type MediaModelCache } from "@instrument-org/ai-gateway/electron";
import Store from "@/electron-main/stores/store";
import { z } from "zod";

/** A cache of image or video models on disk, which also tells who listens of each list written to it. */
export interface DiskMediaModelCache<Model> extends MediaModelCache<Model> {
  /** Hears each list written to the cache, until the answer is called. */
  onWritten(listener: () => void): () => void;
}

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
}): DiskMediaModelCache<Model> {
  const StoreSchema = z.object({
    // Keyed by provider `cacheIdentifier`. A corrupt entry falls back to [],
    // which read() treats as cold.
    models: z.record(z.string(), z.array(model).catch([])).default({}),
  });
  type CacheStore = z.output<typeof StoreSchema>;

  let store: null | Store<CacheStore> = null;
  const opened = (): Store<CacheStore> => {
    if (store === null) {
      const defaults = StoreSchema.parse({});
      store = new Store<CacheStore>({
        defaults,
        deserialize: (value) => {
          // A disposable cache: anything unreadable is cold.
          try {
            const parsed = StoreSchema.safeParse(JSON.parse(value));
            if (parsed.success) {
              return parsed.data;
            }
            logger.error(`Failed to parse ${name}`, parsed.error);
          } catch (error) {
            logger.error(`Failed to read ${name}`, error);
          }
          return defaults;
        },
        name,
      });
    }
    return store;
  };

  // The list last written per connection in this process, so an unchanged
  // one is not written again on every listing.
  const lastWritten = new Map<string, string>();
  const writtenListeners = new Set<() => void>();

  return {
    onWritten(listener) {
      writtenListeners.add(listener);
      return () => {
        writtenListeners.delete(listener);
      };
    },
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
        return;
      }
      for (const listener of writtenListeners) {
        listener();
      }
    },
  };
}
