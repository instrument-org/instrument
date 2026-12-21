import { type ImageModelV4 } from "@ai-sdk/provider";
import {
  type AIProviderType,
  type CaptureExceptionFunction,
  isExpectedNetworkError,
  OUR_MODELS,
  type WorkspaceServerURL,
} from "@instrument-org/shared";
import { Result } from "typescript-result";

import { type AIGatewayImageModel } from "../schemas/image-model";
import { AIGatewayModelURI } from "../schemas/model-uri";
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
import {
  defaultImageModel,
  type KnownImageModel,
  knownImageModels,
} from "./image-capabilities";
import { type ImageModelCache } from "./model-cache";
import {
  filterImageGenerationConfigs,
  getProviderMetadata,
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

/** A connection as the person knows it: its own name, else its provider's. */
export function connectionName(
  config: Pick<AIGatewayProviderConfig.Type, "displayName" | "type">,
): string {
  return config.displayName || getProviderMetadata(config.type).name;
}

/** A known model on one connection, with the URI that stores it there. */
function onConnection(
  known: KnownImageModel,
  config: ImageProviderConfig,
): AIGatewayImageModel.Type {
  const { canonicalId, replacedBy, ...model } = known;
  return {
    ...model,
    ...(replacedBy && {
      replacedBy: AIGatewayModelURI.CanonicalIdSchema.parse(replacedBy),
    }),
    uri: AIGatewayModelURI.fromModel({
      author: known.maker,
      canonicalId: AIGatewayModelURI.CanonicalIdSchema.parse(canonicalId),
      params: { provider: config.type, providerConfigId: config.id },
    }),
  };
}

/**
 * The image models a connection runs: OpenRouter's from its images catalog
 * (the last list read when the catalog can't be, else an error), every other
 * kind's from the list kept here. Empty for a connection that makes none.
 */
export async function listImageModels(
  config: AIGatewayProviderConfig.Type,
  {
    captureException,
    imageModelCache,
  }: {
    captureException?: CaptureExceptionFunction;
    imageModelCache?: ImageModelCache;
  } = {},
): Promise<Result<AIGatewayImageModel.Type[], Error>> {
  const [imageConfig] = filterImageGenerationConfigs([config]);
  if (!imageConfig) {
    return Result.ok([]);
  }
  if (imageConfig.type !== "openrouter") {
    return Result.ok(
      knownImageModels(imageConfig.type).map((known) =>
        onConnection(known, imageConfig),
      ),
    );
  }
  const fetched = await fetchOpenRouterImageModels(imageConfig);
  if (fetched.ok && fetched.value.length > 0) {
    const models = fetched.value.map((known) =>
      onConnection(known, imageConfig),
    );
    imageModelCache?.write(imageConfig.cacheIdentifier, models);
    return Result.ok(models);
  }
  if (!fetched.ok && !isExpectedNetworkError(fetched.error)) {
    captureException?.(fetched.error);
  }
  const cached = imageModelCache?.read(imageConfig.cacheIdentifier);
  if (cached) {
    return Result.ok(cached);
  }
  return Result.error(
    fetched.ok
      ? new Error(`${connectionName(imageConfig)} lists no image models`)
      : fetched.error,
  );
}

/**
 * The image model the app picks when nobody has chosen one: the first
 * connection that makes images in `FIRST_IMAGE_MODEL_ORDER`, at the model
 * its kind made images with before the setting existed. Undefined when
 * nothing connected makes images.
 */
export function firstImageModelURI(
  configs: AIGatewayProviderConfig.Type[],
): AIGatewayModelURI.Type | undefined {
  const imageConfigs = filterImageGenerationConfigs(configs);
  for (const type of FIRST_IMAGE_MODEL_ORDER) {
    const config = imageConfigs.find((candidate) => candidate.type === type);
    if (config) {
      return onConnection(defaultImageModel(config.type), config).uri;
    }
  }
  return undefined;
}

/**
 * What the person would call a stored image model and its connection, from
 * the URI alone where nothing listed it: the name a known list gives it,
 * else its id, and the connection's name, else its provider's.
 */
export function imageModelWords(
  uri: AIGatewayModelURI.Type,
  configs: AIGatewayProviderConfig.Type[],
): {
  connection: string;
  model: string;
  provider: AIProviderType | undefined;
} {
  const parsed = AIGatewayModelURI.parse(uri);
  if (!parsed.ok) {
    return {
      connection: "",
      model: uri.split("?")[0] ?? uri,
      provider: undefined,
    };
  }
  const { author, canonicalId, params } = parsed.value;
  const config = configs.find(({ id }) => id === params.providerConfigId);
  const known = makesImages(params.provider)
    ? knownImageModels(params.provider).find(
        (model) => model.maker === author && model.canonicalId === canonicalId,
      )
    : undefined;
  return {
    connection: config
      ? connectionName(config)
      : getProviderMetadata(params.provider).name,
    model: known?.name ?? canonicalId,
    provider: params.provider,
  };
}

/**
 * The stored image model can't make images now. `connection`: the connection
 * it names is not among those on (signed out, turned off, or removed).
 * `not-listed`: the connection no longer lists the model.
 */
export class ImageModelUnavailable extends Error {
  readonly connection: string;
  readonly model: string;
  readonly provider: AIProviderType | undefined;
  readonly reason: "connection" | "not-listed";
  readonly type = "gateway-image-model-unavailable-error";

  constructor({
    connection,
    model,
    provider,
    reason,
  }: {
    connection: string;
    model: string;
    provider: AIProviderType | undefined;
    reason: "connection" | "not-listed";
  }) {
    super(
      reason === "connection"
        ? `${model} on ${connection} can't be reached: ${connection} isn't connected`
        : `${connection} no longer lists ${model}`,
    );
    this.connection = connection;
    this.model = model;
    this.provider = provider;
    this.reason = reason;
  }
}

/**
 * The stored image model on its own connection, exactly: never another
 * connection's, and never another model. A model OpenRouter's catalog can't
 * be read for is still tried, with no settings, since the request may well
 * work where the listing did not.
 */
export async function findImageModel({
  captureException,
  configs,
  imageModelCache,
  uri,
}: {
  captureException?: CaptureExceptionFunction;
  configs: AIGatewayProviderConfig.Type[];
  imageModelCache?: ImageModelCache;
  uri: AIGatewayModelURI.Type;
}): Promise<
  Result<
    { config: ImageProviderConfig; model: AIGatewayImageModel.Type },
    ImageModelUnavailable
  >
> {
  const words = imageModelWords(uri, configs);
  const parsed = AIGatewayModelURI.parse(uri);
  const [config] = filterImageGenerationConfigs(
    configs.filter(
      ({ id }) => parsed.ok && id === parsed.value.params.providerConfigId,
    ),
  );
  if (!parsed.ok || !config) {
    return Result.error(
      new ImageModelUnavailable({ ...words, reason: "connection" }),
    );
  }
  const { author, canonicalId } = parsed.value;
  const listed = await listImageModels(config, {
    captureException,
    imageModelCache,
  });
  const model = listed.ok
    ? listed.value.find((candidate) => {
        const each = AIGatewayModelURI.parse(candidate.uri);
        return (
          each.ok &&
          each.value.author === author &&
          each.value.canonicalId === canonicalId
        );
      })
    : {
        id: `${author}/${canonicalId}`,
        maker: author,
        name: words.model,
        params: {},
        uri,
      };
  if (!model) {
    return Result.error(
      new ImageModelUnavailable({ ...words, reason: "not-listed" }),
    );
  }
  return Result.ok({ config, model });
}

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
