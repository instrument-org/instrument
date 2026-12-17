import { publisher } from "@/electron-main/rpc/publisher";
import {
  clearImageModelURI,
  getImageModelURI,
  setImageModelURI,
} from "@/electron-main/stores/workspace/image-model";
import {
  AIGatewayModelURI,
  type AIGatewayProviderConfig,
  connectionName,
  firstImageModelURI,
  imageModelWords,
} from "@instrument-org/ai-gateway";
import { modelWords } from "@instrument-org/workspace/electron";
import { IMAGE_MODEL_SETTING } from "@/shared/actions";

import { recordPersonAction } from "./actions";
import { getAIProviderConfigs } from "./get-ai-provider-configs";

/**
 * Sets the image model as the app chooses it on its own: the action log keeps
 * it as the app's change.
 */
function setImageModelAsApp(modelURI: AIGatewayModelURI.Type) {
  setImageModelURI(modelURI);
  recordPersonAction({
    by: "app",
    kind: "setting",
    name: IMAGE_MODEL_SETTING,
    value: modelWords(modelURI),
  });
}

/**
 * Stores the image model the app picks from what is connected, with none
 * stored: the first time an image is needed, and at launch. Once one is
 * stored, only the person moves it.
 */
export function storeFirstImageModel(): AIGatewayModelURI.Type | undefined {
  const stored = getImageModelURI();
  if (stored !== undefined) {
    return stored;
  }
  const picked = firstImageModelURI(getAIProviderConfigs());
  if (picked !== undefined) {
    setImageModelAsApp(picked);
  }
  return picked;
}

/**
 * The image model a chat makes its next image with, as `WorkspaceConfig`
 * hands it over: the stored one, or the app's first pick, stored now.
 */
export function imageModelURIForUse(): Promise<
  AIGatewayModelURI.Type | undefined
> {
  return Promise.resolve(storeFirstImageModel());
}

/**
 * The image model Settings shows: the stored one, or with none stored, the
 * one the next image would store, left unstored.
 */
export function effectiveImageModelURI(): AIGatewayModelURI.Type | undefined {
  return getImageModelURI() ?? firstImageModelURI(getAIProviderConfigs());
}

/** Saves the image model the person picked, and answers whether that changed it. */
export function saveImageModelAsPerson(modelURI: AIGatewayModelURI.Type) {
  if (getImageModelURI() === modelURI) {
    return false;
  }
  setImageModelURI(modelURI);
  return true;
}

/**
 * Clears the image model when the connection it is on is removed, and says
 * so with the one the next image would set in its place. Called once the
 * connection is gone. A connection only signed out keeps the pick.
 */
export function forgetImageModelOf(
  removed: Pick<AIGatewayProviderConfig.Type, "displayName" | "id" | "type">,
): void {
  const stored = getImageModelURI();
  const parsed = stored && AIGatewayModelURI.parse(stored);
  if (
    !parsed ||
    !parsed.ok ||
    parsed.value.params.providerConfigId !== removed.id
  ) {
    return;
  }
  clearImageModelURI();
  const configs = getAIProviderConfigs();
  const fallback = firstImageModelURI(configs);
  publisher.publish("image-model.reset", {
    fallback:
      fallback === undefined
        ? null
        : { ...namesOf(fallback, configs), uri: fallback },
    removed: {
      connection: connectionName(removed),
      model: namesOf(stored, configs).model,
    },
  });
}

function namesOf(
  modelURI: AIGatewayModelURI.Type,
  configs: AIGatewayProviderConfig.Type[],
) {
  const { connection, model } = imageModelWords(modelURI, configs);
  return { connection, model };
}
