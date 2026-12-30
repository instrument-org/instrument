import { type ImageModelV4 } from "@ai-sdk/provider";
import { OUR_MODELS } from "@instrument-org/shared";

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
import { type ImageGenerationProviderType } from "./providers/metadata";

export type AISDKImageModelResult = { model: ImageModelV4; type: "image" };

export type ImageProviderConfig = AIGatewayProviderConfig.Type & {
  type: ImageGenerationProviderType;
};

/** The image model ready to call on its connection. */
export async function getImageModelFor({
  config,
  model,
  gatewayFetch,
}: {
  config: ImageProviderConfig;
  model: AIGatewayImageModel.Type;
  gatewayFetch: typeof globalThis.fetch;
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
    testOverride ?? (await sdkImageModel({ config, model, gatewayFetch }));
  return { ...built, config, entry: model };
}

async function sdkImageModel({
  config,
  model,
  gatewayFetch,
}: {
  config: ImageProviderConfig;
  model: AIGatewayImageModel.Type;
  gatewayFetch: typeof globalThis.fetch;
}): Promise<AISDKImageModelResult> {
  const image = (built: ImageModelV4) => ({
    model: built,
    type: "image" as const,
  });
  switch (config.type) {
    case "deepinfra": {
      return image(
        (await createDeepInfraSDK(config, gatewayFetch)).image(model.id),
      );
    }
    case "fireworks": {
      return image(
        (await createFireworksSDK(config, gatewayFetch)).imageModel(model.id),
      );
    }
    case "google": {
      return image(
        (await createGoogleSDK(config, gatewayFetch)).imageModel(model.id),
      );
    }
    case "openai": {
      return image(
        (await createOpenAISDK(config, gatewayFetch)).image(model.id),
      );
    }
    case "openrouter":
    case OUR_MODELS.providerType: {
      return image(
        (await createOpenRouterSDK(config, gatewayFetch)).imageModel(model.id),
      );
    }
    case "vercel": {
      return image(createVercelSDK(config, gatewayFetch).imageModel(model.id));
    }
    case "grok-account":
    case "x-ai": {
      return image(
        (await createXAISDK(config, gatewayFetch)).imageModel(model.id),
      );
    }
    default: {
      const exhaustive: never = config.type;
      throw new Error(`Unhandled provider type: ${JSON.stringify(exhaustive)}`);
    }
  }
}
