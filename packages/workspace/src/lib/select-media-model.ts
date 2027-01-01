import {
  type AIGatewayImageModel,
  AIGatewayModelURI,
  type AIGatewayProviderConfig,
  type AIGatewayVideoModel,
  connectionName,
  findImageModel,
  findVideoModel,
  firstImageModelURI,
  firstVideoModelURI,
  type ImageProviderConfig,
  type MediaModelUnavailable,
  type VideoProviderConfig,
} from "@instrument-org/ai-gateway";
import {
  CHATGPT_ACCOUNT_PROVIDER_CONFIG,
  type CaptureExceptionFunction,
  CLAUDE_ACCOUNT_PROVIDER_CONFIG,
  GROK_ACCOUNT_PROVIDER_CONFIG,
} from "@instrument-org/shared";
import { err, ok, type Result } from "neverthrow";

import { type ModelAccess } from "./model-access/model-access";
import { report } from "./reporter";

/** Nothing connected makes this kind of media, so no model is set. */
export class NoMediaProvider extends Error {
  readonly type = "workspace-no-media-provider-error";
}

/** The connections that are an account of the person's own subscription, which can have several. */
const SUBSCRIPTION_ACCOUNTS = new Set<string>([
  CHATGPT_ACCOUNT_PROVIDER_CONFIG.type,
  CLAUDE_ACCOUNT_PROVIDER_CONFIG.type,
  GROK_ACCOUNT_PROVIDER_CONFIG.type,
]);

/**
 * The model Settings names can't make anything now: its connection is not on
 * (`connection`), or no longer lists it (`not-listed`). `signedOut` says this
 * computer knows the connection as signed out or turned off, rather than gone,
 * and `hasOther` that another account of the same subscription is connected, so
 * only the model's own can be said to be off.
 */
export class MediaModelUnreachable extends Error {
  readonly model: { connection: string; name: string };
  readonly provider: string | undefined;
  readonly reason: "connection" | "not-listed";
  readonly signedOut: boolean;
  readonly type = "workspace-media-model-unreachable-error";

  constructor({
    hasOther,
    makes,
    signedOut,
    unavailable: { connection, model, provider, reason },
  }: {
    hasOther: boolean;
    makes: string;
    signedOut: boolean;
    unavailable: Pick<
      MediaModelUnavailable,
      "connection" | "model" | "provider" | "reason"
    >;
  }) {
    const itsConnection = hasOther ? `its ${connection} account` : connection;
    super(
      reason === "not-listed"
        ? `${connection} no longer offers ${model}.`
        : signedOut
          ? `${model} can’t make ${makes} while ${itsConnection} is signed out or turned off.`
          : `${model} can’t make ${makes}: ${itsConnection} isn’t connected.`,
    );
    this.model = { connection, name: model };
    this.provider = provider;
    this.reason = reason;
    this.signedOut = signedOut;
  }
}

/** How a model is selected. */
interface SelectOptions {
  /**
   * Answers from the connection's list as last read, rather than wait for its
   * provider, for a caller a slow provider must not hold up.
   */
  lastRead?: boolean;
}

/** The image model Settings names, on its own connection. */
export interface SelectedImageModel {
  config: ImageProviderConfig;
  /** Its connection's list was never read, so what the model takes may not be all it does. */
  isUnread?: boolean;
  model: AIGatewayImageModel.Type;
}

/** The video model Settings names, on its own connection. */
export interface SelectedVideoModel {
  config: VideoProviderConfig;
  /** As an image model's. */
  isUnread?: boolean;
  model: AIGatewayVideoModel.Type;
}

/** The model and connection as the person knows them, for what a failure says. */
export function selectedModelWords({
  config,
  model,
}: {
  config: Pick<AIGatewayProviderConfig.Type, "displayName" | "type">;
  model: { name: string };
}) {
  return { connection: connectionName(config), name: model.name };
}

/**
 * The image model every image is made with: exactly the one Settings names,
 * on the connection it names, with no other to fall back on. Fails when
 * nothing is set and nothing connected makes images, or when the one set
 * can't be reached.
 */
export function selectImageModel(
  models: ModelAccess,
  { lastRead }: SelectOptions = {},
): Promise<
  Result<SelectedImageModel, MediaModelUnreachable | NoMediaProvider>
> {
  return selected(models, {
    find: (options) =>
      findImageModel({
        ...options,
        cache: models.imageModelCache,
        lastRead,
      }),
    firstURI: firstImageModelURI,
    makes: "images",
    settingURI: models.imageModelURI,
  });
}

/** The video model every clip is made with, held to as an image's is. */
export function selectVideoModel(
  models: ModelAccess,
  { lastRead }: SelectOptions = {},
): Promise<
  Result<SelectedVideoModel, MediaModelUnreachable | NoMediaProvider>
> {
  return selected(models, {
    find: (options) =>
      findVideoModel({
        ...options,
        cache: models.videoModelCache,
        lastRead,
      }),
    firstURI: firstVideoModelURI,
    makes: "videos",
    settingURI: models.videoModelURI,
  });
}

async function selected<Selected>(
  models: ModelAccess,
  {
    find,
    firstURI,
    makes,
    settingURI,
  }: {
    find: (options: {
      captureException: CaptureExceptionFunction;
      configs: AIGatewayProviderConfig.Type[];
      uri: AIGatewayModelURI.Type;
    }) => Promise<
      | { error: MediaModelUnavailable; ok: false }
      | { ok: true; value: Selected }
    >;
    firstURI: (
      configs: AIGatewayProviderConfig.Type[],
    ) => AIGatewayModelURI.Type | undefined;
    makes: string;
    settingURI: (() => Promise<AIGatewayModelURI.Type | undefined>) | undefined;
  },
): Promise<Result<Selected, MediaModelUnreachable | NoMediaProvider>> {
  const configs = models.getAIProviderConfigs();
  const uri = settingURI ? await settingURI() : firstURI(configs);
  if (uri === undefined) {
    return err(
      new NoMediaProvider(`No AI provider that makes ${makes} is connected.`),
    );
  }
  const found = await find({
    captureException: report,
    configs,
    uri,
  });
  if (found.ok) {
    return ok(found.value);
  }
  const parsed = AIGatewayModelURI.parse(uri);
  const { provider } = found.error;
  return err(
    new MediaModelUnreachable({
      hasOther:
        provider !== undefined &&
        SUBSCRIPTION_ACCOUNTS.has(provider) &&
        configs.some(({ type }) => type === provider),
      makes,
      signedOut:
        parsed.ok &&
        (models.modelRoutes
          ?.unavailable()
          .has(parsed.value.params.providerConfigId) ??
          false),
      unavailable: found.error,
    }),
  );
}
