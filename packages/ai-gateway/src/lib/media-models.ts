import {
  type AIProviderType,
  type CaptureExceptionFunction,
  isExpectedNetworkError,
} from "@instrument-org/shared";
import { Result } from "typescript-result";

import { AIGatewayModelURI } from "../schemas/model-uri";
import { type AIGatewayProviderConfig } from "../schemas/provider-config";
import { type MediaModelCache } from "./model-cache";
import { getProviderMetadata } from "./providers/metadata";

/** What an image model and a video model have in common. */
interface MediaModel {
  id: string;
  maker: string;
  name: string;
  params: object;
  replacedBy?: AIGatewayModelURI.CanonicalId;
  uri: AIGatewayModelURI.Type;
}

/** One model as a kind of connection lists it, before it is tied to one connection. */
export type KnownMediaModel<Model extends MediaModel> = Omit<
  Model,
  "replacedBy" | "uri"
> & {
  /** The id the model's URI names it by, after its maker. */
  canonicalId: string;
  /** The `canonicalId` of the model of this kind that replaced it. */
  replacedBy?: string;
};

/** Each kind of connection's models, and the one the app picks for that kind. */
export type KnownMediaModels<
  Type extends AIProviderType,
  Model extends MediaModel,
> = Record<
  Type,
  { defaultId: string; models: readonly KnownMediaModel<Model>[] }
>;

/**
 * One kind of media the app makes with a model the person picks: which
 * connections make it, the models each is known to run, and the catalogs
 * read for the connections that have one.
 */
export interface MediaKind<
  Type extends AIProviderType,
  Model extends MediaModel,
> {
  /** The connections whose list is read from the provider, by kind. */
  catalogs: Partial<
    Record<
      Type,
      (
        config: AIGatewayProviderConfig.Type,
      ) => PromiseLike<Result<KnownMediaModel<Model>[], Error>>
    >
  >;
  /** The order the app picks a connection in before the person has chosen a model. */
  firstOrder: readonly Type[];
  known: KnownMediaModels<Type, Model>;
  /** Whether a kind of connection makes it. */
  makes: (type: AIProviderType) => type is Type;
  /** What a message calls it: "image", "video". */
  noun: string;
  /** The settings of a model whose catalog can't be read. */
  noParams: Model["params"];
}

type ConfigOf<Type extends AIProviderType> = AIGatewayProviderConfig.Type & {
  type: Type;
};

/** A connection as the person knows it: its own name, else its provider's. */
export function connectionName(
  config: Pick<AIGatewayProviderConfig.Type, "displayName" | "type">,
): string {
  return config.displayName || getProviderMetadata(config.type).name;
}

/**
 * The person's stored model can't be used now. `connection`: the connection
 * it names is not among those on (signed out, turned off, or removed).
 * `not-listed`: the connection no longer lists the model.
 */
export class MediaModelUnavailable extends Error {
  readonly connection: string;
  readonly model: string;
  readonly provider: AIProviderType | undefined;
  readonly reason: "connection" | "not-listed";
  readonly type = "gateway-media-model-unavailable-error";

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

export function defaultMediaModel<
  Type extends AIProviderType,
  Model extends MediaModel,
>(
  { known, noun }: Pick<MediaKind<Type, Model>, "known" | "noun">,
  type: Type,
): KnownMediaModel<Model> {
  const { defaultId, models } = known[type];
  const found = models.find((model) => model.id === defaultId);
  if (!found) {
    throw new Error(`No default ${noun} model for ${type}`);
  }
  return found;
}

/** Listing, picking and finding the models of one kind of media. */
export function mediaModels<
  Type extends AIProviderType,
  Model extends MediaModel,
>(kind: MediaKind<Type, Model>) {
  const configsMaking = (configs: AIGatewayProviderConfig.Type[]) =>
    configs.filter((config): config is ConfigOf<Type> =>
      kind.makes(config.type),
    );

  /** A known model on one connection, with the URI that stores it there. */
  const onConnection = (
    model: KnownMediaModel<Model>,
    config: ConfigOf<Type>,
  ): Model => {
    const { canonicalId, replacedBy, ...rest } = model;
    return {
      ...rest,
      ...(replacedBy && {
        replacedBy: AIGatewayModelURI.CanonicalIdSchema.parse(replacedBy),
      }),
      uri: AIGatewayModelURI.fromModel({
        author: model.maker,
        canonicalId: AIGatewayModelURI.CanonicalIdSchema.parse(canonicalId),
        params: { provider: config.type, providerConfigId: config.id },
      }),
      // The known model is `Model` without its two connection fields, which
      // are put back here; TypeScript can't see that through the generic.
    } as unknown as Model;
  };

  /**
   * The models a connection runs: from its provider's catalog where it has
   * one (the last list read when the catalog can't be, else an error), else
   * from the list kept here. Empty for a connection that makes none.
   */
  const list = async (
    config: AIGatewayProviderConfig.Type,
    {
      cache,
      captureException,
    }: {
      cache?: MediaModelCache<Model>;
      captureException?: CaptureExceptionFunction;
    } = {},
  ): Promise<Result<Model[], Error>> => {
    const [mediaConfig] = configsMaking([config]);
    if (!mediaConfig) {
      return Result.ok([]);
    }
    const fetchCatalog = kind.catalogs[mediaConfig.type];
    if (!fetchCatalog) {
      return Result.ok(
        kind.known[mediaConfig.type].models.map((model) =>
          onConnection(model, mediaConfig),
        ),
      );
    }
    const fetched = await fetchCatalog(mediaConfig);
    if (fetched.ok && fetched.value.length > 0) {
      const models = fetched.value.map((model) =>
        onConnection(model, mediaConfig),
      );
      cache?.write(mediaConfig.cacheIdentifier, models);
      return Result.ok(models);
    }
    if (!fetched.ok && !isExpectedNetworkError(fetched.error)) {
      captureException?.(fetched.error);
    }
    const cached = cache?.read(mediaConfig.cacheIdentifier);
    if (cached) {
      return Result.ok(cached);
    }
    return Result.error(
      fetched.ok
        ? new Error(
            `${connectionName(mediaConfig)} lists no ${kind.noun} models`,
          )
        : fetched.error,
    );
  };

  /**
   * A connection's models without waiting for its provider: a catalog's as
   * last read, undefined where it never was, while a fresh read goes on for
   * the next to ask. A caller that keeps no lists has none to be given, so it
   * gets the fresh one.
   */
  const listLastRead = async (
    config: ConfigOf<Type>,
    {
      cache,
      captureException,
    }: {
      cache?: MediaModelCache<Model>;
      captureException?: CaptureExceptionFunction;
    },
  ): Promise<Result<Model[], Error> | undefined> => {
    const fresh = list(config, { cache, captureException });
    if (!cache || !kind.catalogs[config.type]) {
      return fresh;
    }
    fresh.catch((error: unknown) => {
      captureException?.(error);
    });
    const last = cache.read(config.cacheIdentifier);
    return last && Result.ok(last);
  };

  /**
   * The model the app picks when nobody has chosen one: the first connection
   * of `firstOrder` that is on, at its kind's default. Undefined when nothing
   * connected makes this kind of media.
   */
  const firstURI = (
    configs: AIGatewayProviderConfig.Type[],
  ): AIGatewayModelURI.Type | undefined => {
    const making = configsMaking(configs);
    for (const type of kind.firstOrder) {
      const config = making.find((candidate) => candidate.type === type);
      if (config) {
        return onConnection(defaultMediaModel(kind, config.type), config).uri;
      }
    }
    return undefined;
  };

  /**
   * What the person would call a stored model and its connection, from the
   * URI alone where nothing listed it: the name a known list gives it, else
   * its id, and the connection's name, else its provider's.
   */
  const words = (
    uri: AIGatewayModelURI.Type,
    configs: AIGatewayProviderConfig.Type[],
  ): {
    connection: string;
    model: string;
    provider: AIProviderType | undefined;
  } => {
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
    const known = kind.makes(params.provider)
      ? kind.known[params.provider].models.find(
          (model) =>
            model.maker === author && model.canonicalId === canonicalId,
        )
      : undefined;
    return {
      connection: config
        ? connectionName(config)
        : getProviderMetadata(params.provider).name,
      model: known?.name ?? canonicalId,
      provider: params.provider,
    };
  };

  /**
   * The stored model on its own connection, exactly: never another
   * connection's, and never another model. A model whose catalog can't be
   * read is still tried, with the settings it is known to take, if any, since
   * the request may well work where the listing did not. `lastRead` answers
   * from the catalog as last read rather than wait for the provider, and
   * `isUnread` says that it never was.
   */
  const find = async ({
    cache,
    captureException,
    configs,
    lastRead = false,
    uri,
  }: {
    cache?: MediaModelCache<Model>;
    captureException?: CaptureExceptionFunction;
    configs: AIGatewayProviderConfig.Type[];
    lastRead?: boolean;
    uri: AIGatewayModelURI.Type;
  }): Promise<
    Result<
      { config: ConfigOf<Type>; isUnread: boolean; model: Model },
      MediaModelUnavailable
    >
  > => {
    const named = words(uri, configs);
    const parsed = AIGatewayModelURI.parse(uri);
    const [config] = configsMaking(
      configs.filter(
        ({ id }) => parsed.ok && id === parsed.value.params.providerConfigId,
      ),
    );
    if (!parsed.ok || !config) {
      return Result.error(
        new MediaModelUnavailable({ ...named, reason: "connection" }),
      );
    }
    const { author, canonicalId } = parsed.value;
    const listed = await (lastRead ? listLastRead : list)(config, {
      cache,
      captureException,
    });
    const known = kind.known[config.type].models.find(
      (candidate) =>
        candidate.maker === author && candidate.canonicalId === canonicalId,
    );
    const model = listed?.ok
      ? listed.value.find((candidate) => {
          const each = AIGatewayModelURI.parse(candidate.uri);
          return (
            each.ok &&
            each.value.author === author &&
            each.value.canonicalId === canonicalId
          );
        })
      : known
        ? onConnection(known, config)
        : // Every field `MediaModel` requires; what a kind adds is optional.
          ({
            id: `${author}/${canonicalId}`,
            maker: author,
            name: named.model,
            params: kind.noParams,
            uri,
          } as unknown as Model);
    if (!model) {
      return Result.error(
        new MediaModelUnavailable({ ...named, reason: "not-listed" }),
      );
    }
    return Result.ok({ config, isUnread: listed === undefined, model });
  };

  return { find, firstURI, list, words };
}
