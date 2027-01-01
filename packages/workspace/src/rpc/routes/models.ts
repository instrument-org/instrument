import {
  AIGatewayImageModel,
  AIGatewayVideoModel,
  mediaModelListSchema,
  ModelListSchema,
  onReportedFastMode,
} from "@instrument-org/ai-gateway";
import { onReportedContextLength } from "@instrument-org/ai-gateway/context-windows";
import {
  AIGatewayModelURI,
  ModelChoiceSchema,
} from "@instrument-org/ai-gateway/schemas";
import { DEFAULT_MODEL_SETTING } from "@instrument-org/shared";
import { eventIterator } from "@orpc/server";
import { z } from "zod";

import { recordAction } from "../../lib/actions/log";
import { modelWords } from "../../lib/actions/model-words";
import { TypedError } from "../../lib/errors";
import {
  defaultModelChoice,
  effectiveDefaultModelURI,
  saveDefaultModelAsPerson,
  storedDefaultModelURI,
} from "../../lib/model-access/default-model";
import {
  claudeUsageReading,
  claudeUsageStands,
  readClaudeUsage,
} from "../../lib/model-access/claude-usage";
import {
  effectiveMediaModelURI,
  type MediaModelKind,
  saveMediaModelAsPerson,
} from "../../lib/model-access/media-model";
import {
  cachedModelList,
  claudeStatusKnown,
  imageModels as imageModelsOf,
  listModels,
  type MediaModels,
  videoModels as videoModelsOf,
} from "../../lib/model-access/model-list";
import { ListedUsageSchema } from "../../lib/records/device-connections-file";
import { MediaModelResetSchema } from "../../schemas/media-model-reset";
import { base, toORPCError } from "../base";
import { distinct, liveRead } from "../live-read";
import { publisher } from "../publisher";
import { type ModelAccess } from "../../lib/model-access/model-access";

let followsReports = false;

/**
 * Says the models changed whenever a provider reports what the models'
 * choices and details read: a Claude account's Claude Code saying whether
 * it runs fast, or the window a provider says it ran a model in.
 */
function followReports() {
  if (followsReports) {
    return;
  }
  followsReports = true;
  onReportedFastMode(() => {
    publisher.publish("models.changed", null);
  });
  onReportedContextLength(() => {
    publisher.publish("models.changed", null);
  });
}

/** Every connection's chat models, fetched or cached. */
const list = base
  .output(ModelListSchema)
  .handler(({ context }) => listModels(context.services.models));

/** The default model, read again whenever what it is worked out from changes. */
function liveDefault(
  read: (access: ModelAccess) => Promise<AIGatewayModelURI.Type | undefined>,
) {
  return base
    .output(eventIterator(AIGatewayModelURI.Schema.optional()))
    .handler(async function* ({ context, signal }) {
      yield* liveRead({
        changes: [publisher.subscribe("defaultModel.changed", { signal })],
        read: () => read(context.services.models),
      });
    });
}

/**
 * Saves the model the person picked, or sent a new chat with, as the
 * default, and answers whether that changed it. Every message sent from a
 * new chat, and every pick in the model picker of a chat with no schedule,
 * saves its model here;
 * the action log keeps only a save that changed it.
 */
const setDefaultModelURI = base
  .input(
    z.object({
      /** What was chosen for it, for the next new chat to open with. */
      choice: ModelChoiceSchema.optional(),
      /** Whether only the model was picked, so what was chosen for it stays where it is the default already. */
      keepsChoice: z.boolean().optional(),
      modelURI: AIGatewayModelURI.Schema,
      /** Whether the model was only gone along with, so just `choice` is saved, and only where the model is the default. */
      onlyChoice: z.boolean().optional(),
      /** The Instrument model this one stands in for until a plan starts. */
      standsInFor: AIGatewayModelURI.Schema.optional(),
    }),
  )
  .output(z.object({ changed: z.boolean() }))
  .handler(async ({ context, errors, input: { modelURI, ...how } }) => {
    let changed: boolean;
    try {
      changed = await saveDefaultModelAsPerson(
        context.services.models,
        modelURI,
        how,
      );
    } catch (error) {
      throw toORPCError(
        new TypedError.Storage("The default model was not saved", {
          cause: error,
        }),
        errors,
      );
    }
    if (changed) {
      recordAction({
        kind: "setting",
        name: DEFAULT_MODEL_SETTING,
        value: modelWords(modelURI),
      });
    }
    return { changed };
  });

const ClaudeUsageSchema = z.object({
  /** The newest read of it failed, so `reading` is an earlier one's, if any. */
  failed: z.boolean().optional(),
  /** Absent where it was never read. */
  reading: ListedUsageSchema.optional(),
});

/** Reads a Claude account's usage from Claude Code now, for everything that shows it. */
const readClaudeUsageNow = base
  .input(z.object({ accountId: z.string() }))
  .handler(async ({ context, input: { accountId } }) => {
    await readClaudeUsage(context.services.models, accountId);
  });

const live = {
  /**
   * How much of a Claude account's plan is used: the reading kept, unless a
   * window of it has started over since, then a fresh one where it no longer
   * stands (`claudeUsageStands`), and each one after it whoever asked for it.
   */
  claudeUsage: base
    .input(z.object({ accountId: z.string() }))
    .output(eventIterator(ClaudeUsageSchema))
    .handler(async function* ({ context, input: { accountId }, signal }) {
      const changes = [publisher.subscribe("claudeUsage.changed", { signal })];
      const kept = claudeUsageReading(accountId);
      let failed = false;
      if (kept && claudeUsageStands(kept, { forMs: Infinity })) {
        yield { reading: kept };
      }
      if (!kept || !claudeUsageStands(kept)) {
        await readClaudeUsage(context.services.models, accountId).catch(() => {
          failed = true;
        });
      }
      yield* distinct(
        liveRead({
          changes,
          read: () => {
            const reading = claudeUsageReading(accountId);
            return {
              ...(failed && reading === kept && { failed }),
              ...(reading && { reading }),
            };
          },
        }),
      );
    }),
  /** What was chosen for the default model when it was last picked or started with. */
  defaultModelChoice: base
    .output(eventIterator(ModelChoiceSchema.optional()))
    .handler(async function* ({ signal }) {
      yield* distinct(
        liveRead({
          changes: [publisher.subscribe("defaultModel.changed", { signal })],
          read: () => Promise.resolve(defaultModelChoice()),
        }),
      );
    }),
  /** The model a new chat starts on, as Settings › Default model has it. */
  defaultModelURI: liveDefault(effectiveDefaultModelURI),
  /** The same with nothing standing in for a default not stored. */
  storedDefaultModelURI: liveDefault(storedDefaultModelURI),
  /**
   * Every connection's chat models: what is known of them already, then the
   * fresh list, read again whenever the connections, the routes or what a
   * person may choose about a model change. A connection a change adds is
   * listed as loading while its provider is asked.
   */
  list: base.output(eventIterator(ModelListSchema)).handler(async function* ({
    context,
    signal,
  }) {
    followReports();
    // Subscribed before anything is read, so a change that lands while the
    // cached or fresh list is on its way is read again rather than lost.
    const changes = [publisher.subscribe("models.changed", { signal })];
    // Even the list as last listed leaves out a Claude account's models
    // until its status is known.
    await claudeStatusKnown(context.services.models);
    const cached = cachedModelList(context.services.models);
    if (cached) {
      yield cached;
    }
    let isFirst = true;
    for await (const _ of liveRead({ changes, read: () => null })) {
      const known = isFirst
        ? undefined
        : cachedModelList(context.services.models);
      isFirst = false;
      if (known?.connections.some(({ isLoading }) => isLoading)) {
        yield known;
      }
      yield await listModels(context.services.models);
    }
  }),
};

/**
 * A media model list: the lists known without reading anything while the
 * fresh read runs, then the fresh one, read again as the connections change.
 */
async function* liveMediaModels<Model>(
  media: MediaModels<Model>,
  signal: AbortSignal | undefined,
) {
  // Subscribed before anything is read, as the chat models' stream is.
  const changes = [publisher.subscribe("models.changed", { signal })];
  const known = await media.known();
  if (known) {
    yield known;
  }
  yield* liveRead({ changes, read: () => media.list() });
}

export const models = {
  list,
  live,
  readClaudeUsage: readClaudeUsageNow,
  setDefaultModelURI,
};

/**
 * What the image and the video model have alike: the one set, a change of it,
 * and word of one cleared.
 */
function mediaModelRoutes({
  changed,
  kind,
  makes,
  reset,
}: {
  changed: "imageModel.changed" | "videoModel.changed";
  kind: MediaModelKind;
  makes: string;
  reset: "imageModel.reset" | "videoModel.reset";
}) {
  return {
    /** The one used: the one set, or with none set, the one the next use would set. */
    modelURI: base
      .output(eventIterator(AIGatewayModelURI.Schema.optional()))
      .handler(async function* ({ context, signal }) {
        yield* liveRead({
          changes: [
            publisher.subscribe(changed, { signal }),
            publisher.subscribe("models.changed", { signal }),
          ],
          read: () =>
            Promise.resolve(
              effectiveMediaModelURI(context.services.models, kind),
            ),
        });
      }),
    /** Each time it is cleared with the connection it was on. */
    reset: base
      .output(eventIterator(MediaModelResetSchema))
      .handler(async function* ({ signal }) {
        yield* publisher.subscribe(reset, { signal });
      }),
    /** Saves the one the person picked, and answers whether that changed it. */
    setModelURI: base
      .input(z.object({ modelURI: AIGatewayModelURI.Schema }))
      .output(z.object({ changed: z.boolean() }))
      .handler(async ({ errors, input: { modelURI } }) => {
        try {
          return { changed: await saveMediaModelAsPerson(kind, modelURI) };
        } catch (error) {
          throw toORPCError(
            new TypedError.Storage(`The ${makes} model was not saved`, {
              cause: error,
            }),
            errors,
          );
        }
      }),
  };
}

const imageModel = mediaModelRoutes({
  changed: "imageModel.changed",
  kind: "image-model",
  makes: "image",
  reset: "imageModel.reset",
});
const videoModel = mediaModelRoutes({
  changed: "videoModel.changed",
  kind: "video-model",
  makes: "video",
  reset: "videoModel.reset",
});

const ImageModelListSchema = mediaModelListSchema(AIGatewayImageModel.Schema);

/** The connections that make images, their models and the one set, for Settings › Image model. */
export const imageModels = {
  list: base
    .output(ImageModelListSchema)
    .handler(({ context }) => imageModelsOf(context.services.models).list()),
  live: {
    list: base
      .output(eventIterator(ImageModelListSchema))
      .handler(({ context, signal }) =>
        liveMediaModels(imageModelsOf(context.services.models), signal),
      ),
    modelURI: imageModel.modelURI,
    reset: imageModel.reset,
  },
  setModelURI: imageModel.setModelURI,
};

const VideoModelListSchema = mediaModelListSchema(AIGatewayVideoModel.Schema);

/** The connections that make videos, their models and the one set, for Settings › Video model. */
export const videoModels = {
  list: base
    .output(VideoModelListSchema)
    .handler(({ context }) => videoModelsOf(context.services.models).list()),
  live: {
    list: base
      .output(eventIterator(VideoModelListSchema))
      .handler(({ context, signal }) =>
        liveMediaModels(videoModelsOf(context.services.models), signal),
      ),
    modelURI: videoModel.modelURI,
    reset: videoModel.reset,
  },
  setModelURI: videoModel.setModelURI,
};
