import { claudeAccountStatusKnown } from "@/electron-main/lib/claude-account";
import { getAIProviderConfigs } from "@/electron-main/lib/get-ai-provider-configs";
import { holdVideoWake } from "@/electron-main/lib/video-provider-watch";
import { base } from "@/electron-main/rpc/base";
import { cachedModelsOf } from "@/electron-main/stores/machine/model-cache";
import { workspaceModelRoutes } from "@/electron-main/stores/workspace/state";
import {
  modelListOf,
  ModelListSchema,
} from "@instrument-org/ai-gateway/electron";
import { eventIterator } from "@orpc/server";
import { z } from "zod";

/**
 * Every connection's chat models as last listed, read from disk without
 * asking any provider, or null where none was: what a window shows until
 * the workspace's host process answers `workspace.models.live.list`, which
 * lists them. Answered once Claude Code's status is known, since until
 * then no Claude account has a connection and the list would leave out its
 * models.
 */
const cached = base.output(ModelListSchema.nullable()).handler(async () => {
  await claudeAccountStatusKnown();
  const providers = getAIProviderConfigs();
  const models = await cachedModelsOf(
    providers.map(({ cacheIdentifier }) => cacheIdentifier),
  );
  return models.length > 0
    ? modelListOf({
        isListing: true,
        models,
        providers,
        routes: workspaceModelRoutes.read(),
      })
    : null;
});

/**
 * Open for as long as a window asks which video provider and model to use:
 * chats waiting on a video wait for the answer (`holdVideoWake`). It ends with
 * the call, so a window that closes, reloads or crashes ends it too.
 */
const choosingVideoModel = base
  .output(eventIterator(z.object({ isHeld: z.literal(true) })))
  .handler(async function* ({ signal }) {
    const release = holdVideoWake();
    try {
      yield { isHeld: true as const };
      await new Promise<void>((resolve) => {
        if (!signal || signal.aborted) {
          resolve();
          return;
        }
        signal.addEventListener(
          "abort",
          () => {
            resolve();
          },
          { once: true },
        );
      });
    } finally {
      release();
    }
  });

export const gateway = {
  models: { cached },
  videoModels: { live: { choosing: choosingVideoModel } },
};
