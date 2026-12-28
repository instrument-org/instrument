import {
  AIGatewayModelURI,
  type AIGatewayProviderConfig,
  connectionName,
  firstImageModelURI,
  firstVideoModelURI,
  imageModelWords,
  videoModelWords,
} from "@instrument-org/ai-gateway/electron";
import {
  IMAGE_MODEL_SETTING,
  VIDEO_MODEL_SETTING,
} from "@instrument-org/shared";

import { publisher } from "../../rpc/publisher";
import { recordAction } from "../actions/log";
import { modelWords } from "../actions/model-words";
import { report } from "../reporter";
import { modelPicks } from "../settings/model-picks";
import { followedModel, ownOrFollowedModel } from "./followed-model";
import { type ModelAccess } from "./model-access";

/** The kinds of media a chat makes with a model of their own. */
export type MediaModelKind = "image-model" | "video-model";

/**
 * What differs between the two: the model the app picks from the connections
 * there are, what the person calls a model, the name the action log keeps a
 * change under, and the event a cleared one is published as.
 */
const MEDIA = {
  "image-model": {
    firstURI: firstImageModelURI,
    name: IMAGE_MODEL_SETTING,
    reset: "imageModel.reset",
    words: imageModelWords,
  },
  "video-model": {
    firstURI: firstVideoModelURI,
    name: VIDEO_MODEL_SETTING,
    reset: "videoModel.reset",
    words: videoModelWords,
  },
} as const;

function namesOf(
  kind: MediaModelKind,
  modelURI: AIGatewayModelURI.Type,
  configs: AIGatewayProviderConfig.Type[],
) {
  const { connection, model } = MEDIA[kind].words(modelURI, configs);
  return { connection, model };
}

/**
 * The model Settings shows: the one set, or with none set, the one another
 * computer picked where it can run here (`followedModel`), or else the one
 * the next use would set, left unset.
 */
export async function effectiveMediaModelURI(
  access: ModelAccess,
  kind: MediaModelKind,
): Promise<AIGatewayModelURI.Type | undefined> {
  return (
    (await ownOrFollowedModel(access, kind))?.model ??
    MEDIA[kind].firstURI(access.getAIProviderConfigs())
  );
}

/**
 * The model a chat makes its next one with: the one set, the one another
 * computer picked where it can run here (`followedModel`), or the app's first
 * pick from what is connected, set now, at launch or as one is first needed.
 * Once one is set, only the person moves it. The action log keeps the app's
 * pick as its change. While what this computer keeps can't be read, the pick
 * is used and not set, since one may be set already.
 */
export async function mediaModelURIForUse(
  access: ModelAccess,
  kind: MediaModelKind,
): Promise<AIGatewayModelURI.Type | undefined> {
  const picks = modelPicks();
  const picked = MEDIA[kind].firstURI(access.getAIProviderConfigs());
  const inUse = picks.inUse(kind);
  if ((inUse && inUse.from !== "followed") || !picked) {
    return inUse?.model;
  }
  const followed = await followedModel(access, kind, { waits: true });
  if (followed || !picks.isRead(kind)) {
    return picks.inUse(kind)?.model ?? followed?.model ?? picked;
  }
  try {
    const isSet = await picks.change(kind, (kept) =>
      picks.inUse(kind) ? undefined : { ...kept, app: { model: picked } },
    );
    if (isSet) {
      recordAction({
        by: "app",
        kind: "setting",
        name: MEDIA[kind].name,
        value: modelWords(picked),
      });
    }
  } catch (error) {
    report(error, { area: "settings" });
  }
  return picks.inUse(kind)?.model ?? picked;
}

/** Sets the image and video model the app picks where none is set. */
export async function setFirstMediaModels(access: ModelAccess): Promise<void> {
  await mediaModelURIForUse(access, "image-model");
  await mediaModelURIForUse(access, "video-model");
}

/**
 * Saves the model the person picked, failing where it is not saved, and
 * answers whether that changed it.
 */
export async function saveMediaModelAsPerson(
  kind: MediaModelKind,
  modelURI: AIGatewayModelURI.Type,
): Promise<boolean> {
  const changed = await modelPicks().pick(kind, {
    by: "person",
    model: modelURI,
  });
  if (changed) {
    recordAction({
      kind: "setting",
      name: MEDIA[kind].name,
      value: modelWords(modelURI),
    });
  }
  return changed;
}

/**
 * Clears the image and video models that are on a connection just removed,
 * and says so with the one the next use would set in its place. A connection
 * only signed out keeps the pick. One that can't be cleared is reported and
 * stays, since the connection is gone all the same.
 */
export async function forgetMediaModelsOf(
  access: ModelAccess,
  removed: Pick<AIGatewayProviderConfig.Type, "displayName" | "id" | "type">,
): Promise<void> {
  for (const kind of ["image-model", "video-model"] as const) {
    const modelURI = modelPicks().inUse(kind)?.model;
    const parsed = modelURI && AIGatewayModelURI.parse(modelURI);
    if (
      !parsed ||
      !parsed.ok ||
      parsed.value.params.providerConfigId !== removed.id
    ) {
      continue;
    }
    try {
      if (!(await modelPicks().forget(kind, modelURI))) {
        continue;
      }
    } catch (error) {
      report(error, { area: "settings" });
      continue;
    }
    const configs = access.getAIProviderConfigs();
    const fallback = await effectiveMediaModelURI(access, kind);
    publisher.publish(MEDIA[kind].reset, {
      fallback:
        fallback === undefined
          ? null
          : { ...namesOf(kind, fallback, configs), uri: fallback },
      removed: {
        connection: connectionName(removed),
        model: namesOf(kind, modelURI, configs).model,
      },
    });
  }
}
