import path from "node:path";

import {
  AIGatewayImageModel,
  AIGatewayModel,
  AIGatewayVideoModel,
  type ImageModelCache,
  type MediaModelCache,
  type ModelCache,
  type VideoModelCache,
} from "@instrument-org/ai-gateway/electron";
import { isEqual } from "radashi";
import { z } from "zod";

import { publisher } from "../../rpc/publisher";
import { readJsonRecord, updateJsonRecord } from "../json-record-file";

/**
 * The files each connection's models are kept in, in the computer's folder
 * (`userDataDir`): app-global, since a connection is, and the same files
 * and shapes main kept them in, so builds older and newer read them.
 */
export const MODEL_CACHE_FILES = {
  image: "image-model-cache.json",
  models: "model-cache.json",
  video: "video-model-cache.json",
} as const;

/**
 * How long a connection's chat models are kept after they were last
 * written: one written before writes were dated, or by a connection since
 * removed or a workspace not opened in that time, is dropped at the next
 * write.
 */
const KEEP_UNWRITTEN_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * How old a list's `written` stamp may grow before an unchanged list is
 * written again, so a connection in use all along is never dropped as
 * unwritten.
 */
const RESTAMP_MS = 24 * 60 * 60 * 1000;

/** Each connection's list by its `cacheIdentifier`; a list this build can't read is cold. */
function listsOf<Model>(model: z.ZodType<Model>) {
  return z.record(z.string(), z.array(model).catch([])).catch({});
}

const ChatModelsFileSchema = z.object({
  models: listsOf(AIGatewayModel.Schema).default({}),
  written: z.record(z.string(), z.number()).catch({}).default({}),
});

type Log = Pick<Console, "error">;

/** A file's record, or an empty one where it is missing or can't be read. */
async function readRecord(file: string, log: Log): Promise<unknown> {
  const read = await readJsonRecord(file);
  if (read.kind === "unreadable") {
    log.error(`Couldn't read ${path.basename(file)}`, read.cause);
  }
  return read.kind === "read" ? read.record : {};
}

/** A list as a read answers it: an empty one is a cold cache, so a degraded write never masks a real "no models". */
function readable<Model>(models: Model[] | undefined): Model[] | undefined {
  return models && models.length > 0 ? models : undefined;
}

/**
 * The chat models' cache (`model-cache.json`): answered from memory, read
 * once at `load`, and each list written changes the file's `models` and
 * `written`, every other field kept. An unchanged list is written again
 * once a day (`RESTAMP_MS`); a list unwritten for 30 days is dropped
 * (`KEEP_UNWRITTEN_MS`). Each list written is said as `models.listed`.
 */
function chatModelCache(file: string, log: Log) {
  let lists: Record<string, AIGatewayModel.Type[]> = {};
  let written: Record<string, number> = {};
  /** Each list last written by this run, and when, so an unchanged one waits for its restamp. */
  const lastWritten = new Map<string, { at: number; serialized: string }>();
  const cache: ModelCache = {
    read: (cacheIdentifier) =>
      readable(
        Object.hasOwn(lists, cacheIdentifier)
          ? lists[cacheIdentifier]
          : undefined,
      ),
    write: (cacheIdentifier, models) => {
      const serialized = JSON.stringify(models);
      const now = Date.now();
      const last = lastWritten.get(cacheIdentifier);
      if (last?.serialized === serialized && now - last.at < RESTAMP_MS) {
        return;
      }
      lastWritten.set(cacheIdentifier, { at: now, serialized });
      written = Object.fromEntries(
        Object.entries(written).filter(
          ([, at]) => now - at < KEEP_UNWRITTEN_MS,
        ),
      );
      written[cacheIdentifier] = now;
      lists = Object.fromEntries(
        Object.keys(written).flatMap((key) => {
          const list = key === cacheIdentifier ? models : lists[key];
          return list ? [[key, list]] : [];
        }),
      );
      const record = { models: lists, written };
      updateJsonRecord(file, () => record).catch((error: unknown) => {
        log.error("Couldn't write the model cache", error);
      });
      publisher.publish("models.listed", null);
    },
  };
  return {
    cache,
    load: async () => {
      const parsed = ChatModelsFileSchema.safeParse(
        await readRecord(file, log),
      );
      lists = parsed.success ? parsed.data.models : {};
      written = parsed.success ? parsed.data.written : {};
    },
  };
}

/**
 * An image or video model cache (`image-model-cache.json`,
 * `video-model-cache.json`): answered from memory, read once at `load`,
 * each list written changes the file's `models`, every other field kept,
 * and a list equal to the one kept is not written again.
 */
function mediaModelCache<Model>(
  file: string,
  model: z.ZodType<Model>,
  log: Log,
) {
  const FileSchema = z.object({ models: listsOf(model).default({}) });
  let lists: Record<string, Model[]> = {};
  const cache: MediaModelCache<Model> = {
    read: (cacheIdentifier) =>
      readable(
        Object.hasOwn(lists, cacheIdentifier)
          ? lists[cacheIdentifier]
          : undefined,
      ),
    write: (cacheIdentifier, models) => {
      if (
        Object.hasOwn(lists, cacheIdentifier) &&
        isEqual(lists[cacheIdentifier], models)
      ) {
        return;
      }
      lists = { ...lists, [cacheIdentifier]: models };
      const record = { models: lists };
      updateJsonRecord(file, () => record).catch((error: unknown) => {
        log.error(`Couldn't write ${path.basename(file)}`, error);
      });
    },
  };
  return {
    cache,
    load: async () => {
      const parsed = FileSchema.safeParse(await readRecord(file, log));
      lists = parsed.success ? parsed.data.models : {};
    },
  };
}

/** The three model caches as the workspace config has them. */
export interface ModelCaches {
  imageModelCache: ImageModelCache;
  modelCache: ModelCache;
  videoModelCache: VideoModelCache;
}

/**
 * The model caches the host keeps in the computer's folder, each the only
 * writer of its file (`MODEL_CACHE_FILES`), read before they answer.
 */
export async function loadModelCaches({
  log,
  userDataDir,
}: {
  log: Log;
  userDataDir: string;
}): Promise<ModelCaches> {
  const chat = chatModelCache(
    path.join(userDataDir, MODEL_CACHE_FILES.models),
    log,
  );
  const image = mediaModelCache(
    path.join(userDataDir, MODEL_CACHE_FILES.image),
    AIGatewayImageModel.Schema,
    log,
  );
  const video = mediaModelCache(
    path.join(userDataDir, MODEL_CACHE_FILES.video),
    AIGatewayVideoModel.Schema,
    log,
  );
  await Promise.all([chat.load(), image.load(), video.load()]);
  return {
    imageModelCache: image.cache,
    modelCache: chat.cache,
    videoModelCache: video.cache,
  };
}
