import { type ImageModelV4 } from "@ai-sdk/provider";
import { OUR_MODELS, type WorkspaceServerURL } from "@instrument-org/shared";

import { type AIGatewayImageModel } from "../schemas/image-model";
import {
  type AIGatewayProviderConfig,
  TEST_IMAGE_MODEL_OVERRIDE_KEY,
} from "../schemas/provider-config";
import {
  createDeepInfraSDK,
  createFireworksSDK,
  createGoogleSDK,
  createOpenAISDK,
  createOpenRouterSDK,
  createVercelSDK,
  createXAISDK,
} from "./ai-sdk-for-provider-config";
import { fetchOpenRouterImageModels } from "./fetch-models/openrouter-images";
import { KNOWN_IMAGE_MODELS } from "./image-capabilities";
import { type MediaKind, mediaModels } from "./media-models";
import {
  type ImageGenerationProviderType,
  makesImages,
} from "./providers/metadata";

/**
 * The order the app picks an image model in before the person has chosen
 * one: the person's own connections that make images, ordered by quality as
 * of 2026-01-30, then Instrument's.
 */
export const FIRST_IMAGE_MODEL_ORDER: ImageGenerationProviderType[] = [
  "openrouter",
  "google",
  "openai",
  "x-ai",
  "grok-account",
  "vercel",
  "fireworks",
  "deepinfra",
  OUR_MODELS.providerType,
];

export type AISDKImageModelResult = { model: ImageModelV4; type: "image" };

export type ImageProviderConfig = AIGatewayProviderConfig.Type & {
  type: ImageGenerationProviderType;
};

const IMAGES = mediaModels({
  catalogs: { openrouter: fetchOpenRouterImageModels },
  firstOrder: FIRST_IMAGE_MODEL_ORDER,
  known: KNOWN_IMAGE_MODELS,
  makes: makesImages,
  noParams: {},
  noun: "image",
} satisfies MediaKind<ImageGenerationProviderType, AIGatewayImageModel.Type>);

export const findImageModel = IMAGES.find;
export const firstImageModelURI = IMAGES.firstURI;
export const imageModelWords = IMAGES.words;
export const listImageModels = IMAGES.list;

/** The image model ready to call on its connection. */
export async function getImageModelFor({
  config,
  model,
  workspaceServerURL,
}: {
  config: ImageProviderConfig;
  model: AIGatewayImageModel.Type;
  workspaceServerURL: WorkspaceServerURL;
}): Promise<
  AISDKImageModelResult & {
    config: ImageProviderConfig;
    entry: AIGatewayImageModel.Type;
  }
> {
  const testOverride = (
    config as { [TEST_IMAGE_MODEL_OVERRIDE_KEY]?: AISDKImageModelResult }
  )[TEST_IMAGE_MODEL_OVERRIDE_KEY];
  const built =
    testOverride ??
    (await sdkImageModel({ config, model, workspaceServerURL }));
  return { ...built, config, entry: model };
}

async function sdkImageModel({
  config,
  model,
  workspaceServerURL,
}: {
  config: ImageProviderConfig;
  model: AIGatewayImageModel.Type;
  workspaceServerURL: WorkspaceServerURL;
}): Promise<AISDKImageModelResult> {
  const image = (built: ImageModelV4) => ({
    model: built,
    type: "image" as const,
  });
  switch (config.type) {
    case "deepinfra": {
      return image(
        (await createDeepInfraSDK(config, workspaceServerURL)).image(model.id),
      );
    }
    case "fireworks": {
      return image(
        (await createFireworksSDK(config, workspaceServerURL)).imageModel(
          model.id,
        ),
      );
    }
    case "google": {
      return image(
        (await createGoogleSDK(config, workspaceServerURL)).imageModel(
          model.id,
        ),
      );
    }
    case "openai": {
      return image(
        (await createOpenAISDK(config, workspaceServerURL)).image(model.id),
      );
    }
    case "openrouter":
    case OUR_MODELS.providerType: {
      return image(
        (await createOpenRouterSDK(config, workspaceServerURL)).imageModel(
          model.id,
        ),
      );
    }
    case "vercel": {
      return image(
        createVercelSDK(config, workspaceServerURL).imageModel(model.id),
      );
    }
    case "grok-account":
    case "x-ai": {
      return image(
        (await createXAISDK(config, workspaceServerURL)).imageModel(model.id),
      );
    }
    default: {
      const exhaustive: never = config.type;
      throw new Error(`Unhandled provider type: ${JSON.stringify(exhaustive)}`);
    }
  }
}
