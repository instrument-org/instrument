import {
  type AIGatewayImageModel,
  type AIGatewayModel,
  type AIGatewayModelURI,
  type AIGatewayProviderConfig,
  type AIGatewayVideoModel,
  fetchModelResultsForProviders,
  firstImageModelURI,
  firstVideoModelURI,
  listFailureReason,
  listImageModels,
  listVideoModels,
  makesImages,
  makesVideo,
  type ModelList,
  modelListOf,
} from "@instrument-org/ai-gateway/electron";

import { type WorkspaceConfig } from "../../types";

/** What a model list reads of the workspace config. */
export type ModelListConfig = Pick<
  WorkspaceConfig,
  | "captureException"
  | "claudeAccount"
  | "getAIProviderConfigs"
  | "imageModelCache"
  | "modelCache"
  | "modelRoutes"
  | "refreshExpiredCredentials"
  | "videoModelCache"
>;

/** The kinds of connection whose credential expires and is refreshed. */
const EXPIRING = new Set<AIGatewayProviderConfig.Type["type"]>([
  "chatgpt-account",
  "grok-account",
]);

/**
 * Refreshes each of `configs`' credentials that has expired, so a list asks
 * the provider with one it accepts.
 */
async function refreshExpired(
  config: ModelListConfig,
  configs: readonly AIGatewayProviderConfig.Type[],
): Promise<void> {
  const refresh = config.refreshExpiredCredentials;
  if (!refresh) {
    return;
  }
  await Promise.all(
    configs
      .filter(({ type }) => EXPIRING.has(type))
      .map(({ id }) => refresh(id).catch(() => false)),
  );
}

/** Main's first read of Claude Code's status, by the service that asks for it, once asked. */
const claudeStatusReads = new WeakMap<object, Promise<void>>();

/**
 * Settles once main's first read of Claude Code's status this launch has.
 * Until then main gives no Claude account a connection, so a list read
 * before it, even from a warm cache, would leave out the account's models.
 * Asked of main once; a read that fails is asked again next time, and lets
 * this list go on without it.
 */
export function claudeStatusKnown(
  config: Pick<ModelListConfig, "claudeAccount">,
): Promise<void> {
  const account = config.claudeAccount;
  if (!account) {
    return Promise.resolve();
  }
  let known = claudeStatusReads.get(account);
  if (!known) {
    known = account.statusKnown().catch(() => {
      claudeStatusReads.delete(account);
    });
    claudeStatusReads.set(account, known);
  }
  return known;
}

/**
 * Whether main has read every Claude account's sign-in, asking it to read
 * them once more where it has not. Until it has, a Claude account with no
 * connection is not known to be signed out.
 */
export async function claudeAccountsRead(
  config: Pick<ModelListConfig, "claudeAccount">,
): Promise<boolean> {
  const account = config.claudeAccount;
  if (!account || account.isRead()) {
    return true;
  }
  await account.status({}).catch(() => undefined);
  return account.isRead();
}

/** The lists that failed when last read, by connection id, each with the key it was read with. */
type Failures = Map<string, { apiKey: string; error: ModelList["errors"][0] }>;

const failuresByCache = new WeakMap<object, Failures>();

/** What last failed among the lists `modelCache` keeps. */
function failuresOf({ modelCache }: Pick<ModelListConfig, "modelCache">) {
  let failures = failuresByCache.get(modelCache);
  if (!failures) {
    failures = new Map();
    failuresByCache.set(modelCache, failures);
  }
  return failures;
}

/**
 * Every model the connections that are on list, fetched or cached, and
 * whether any list failed: what the default model is picked from.
 */
export async function fetchModels(config: ModelListConfig): Promise<{
  errors: ModelList["errors"];
  hasFailed: boolean;
  models: AIGatewayModel.Type[];
  providers: AIGatewayProviderConfig.Type[];
}> {
  await refreshExpired(config, config.getAIProviderConfigs());
  // Read after the refresh: each connection is a copy, with its token of then.
  const providers = config.getAIProviderConfigs();
  if (providers.length === 0) {
    return { errors: [], hasFailed: false, models: [], providers };
  }
  const results = await fetchModelResultsForProviders(providers, {
    captureException: config.captureException,
    modelCache: config.modelCache,
  });
  const errors: ModelList["errors"] = [];
  const models: AIGatewayModel.Type[] = [];
  const failures = failuresOf(config);
  for (const [index, result] of results.entries()) {
    const provider = providers[index];
    if (result.ok) {
      models.push(...result.value);
      if (provider) {
        failures.delete(provider.id);
      }
    } else {
      const { error } = result;
      errors.push(error);
      failures.set(error.config.id, {
        apiKey: provider?.apiKey ?? "",
        error,
      });
    }
  }
  return { errors, hasFailed: errors.length > 0, models, providers };
}

/**
 * Every connection's models, fetched or cached, as the picker reads them,
 * once Claude Code's status is known (`claudeStatusKnown`).
 */
export async function listModels(config: ModelListConfig): Promise<ModelList> {
  await claudeStatusKnown(config);
  const { errors, models, providers } = await fetchModels(config);
  return modelListOf({
    errors,
    models,
    providers,
    routes: config.modelRoutes?.read() ?? {},
  });
}

/**
 * What is known of every connection's models without asking any provider:
 * each one's as last listed, or why its list last failed, until its key
 * changes. Undefined when nothing is.
 */
export function cachedModelList(
  config: Pick<
    ModelListConfig,
    "getAIProviderConfigs" | "modelCache" | "modelRoutes"
  >,
): ModelList | undefined {
  const providers = config.getAIProviderConfigs();
  const failures = failuresOf(config);
  const errors: ModelList["errors"] = [];
  const models: AIGatewayModel.Type[] = [];
  for (const { apiKey, cacheIdentifier, id } of providers) {
    const failure = failures.get(id);
    if (failure?.apiKey === apiKey) {
      errors.push(failure.error);
    } else {
      models.push(...(config.modelCache.read(cacheIdentifier) ?? []));
    }
  }
  return models.length > 0 || errors.length > 0
    ? modelListOf({
        errors,
        isListing: true,
        models,
        providers,
        routes: config.modelRoutes?.read() ?? {},
      })
    : undefined;
}

/** One connection's media models, or why they could not be listed. */
type ListResult<Model> = {
  config: AIGatewayProviderConfig.Type;
  result: { ok: false; error: Error } | { ok: true; value: Model[] };
};

/** The models of the connections that make images, or videos. */
export interface MediaModels<Model> {
  /** Every connection's models, read afresh where they are read from a catalog. */
  list(): Promise<MediaModelList<Model>>;
  /**
   * The models known without reading anything: each connection's kept
   * list, and a catalog's as last read. Undefined while one has never been
   * read, so a reader waits for the fresh list rather than show it missing.
   */
  known(): Promise<MediaModelList<Model> | undefined>;
}

/** What a media model list answers. */
interface MediaModelList<Model> {
  connections: {
    displayName?: string;
    firstModelURI?: AIGatewayModelURI.Type;
    id: AIGatewayProviderConfig.Type["id"];
    type: AIGatewayProviderConfig.Type["type"];
  }[];
  errors: ModelList["errors"];
  models: Model[];
}

function mediaModels<Model>(
  config: ModelListConfig,
  {
    cached,
    firstURI,
    list,
    makes,
  }: {
    /**
     * A connection's last list where its models are read from a catalog,
     * undefined where that was never read, and "kept" where the app keeps them.
     */
    cached: (
      config: AIGatewayProviderConfig.Type,
    ) => "kept" | undefined | Model[];
    firstURI: (
      configs: AIGatewayProviderConfig.Type[],
    ) => AIGatewayModelURI.Type | undefined;
    list: (
      config: AIGatewayProviderConfig.Type,
    ) => Promise<ListResult<Model>["result"]>;
    makes: (type: AIGatewayProviderConfig.Type["type"]) => boolean;
  },
): MediaModels<Model> {
  const connectionsOf = () =>
    config.getAIProviderConfigs().filter(({ type }) => makes(type));
  const answer = (results: ListResult<Model>[]): MediaModelList<Model> => ({
    connections: results.map(({ config: each }) => ({
      displayName: each.displayName,
      firstModelURI: firstURI([each]),
      id: each.id,
      type: each.type,
    })),
    errors: results.flatMap(({ config: each, result }) =>
      result.ok
        ? []
        : [
            {
              config: {
                displayName: each.displayName,
                id: each.id,
                type: each.type,
              },
              message: result.error.message,
              reason: listFailureReason(each.type, result.error),
            },
          ],
    ),
    models: results.flatMap(({ result }) => (result.ok ? result.value : [])),
  });
  return {
    known: async () => {
      const results: ListResult<Model>[] = [];
      for (const each of connectionsOf()) {
        const last = cached(each);
        if (last === undefined) {
          return undefined;
        }
        results.push({
          config: each,
          result:
            last === "kept" ? await list(each) : { ok: true, value: last },
        });
      }
      return answer(results);
    },
    list: async () => {
      const connections = connectionsOf();
      await refreshExpired(config, connections);
      return answer(
        await Promise.all(
          connections.map(async (each) => ({
            config: each,
            result: await list(each),
          })),
        ),
      );
    },
  };
}

/** The connections that make images, with their models. */
export function imageModels(
  config: ModelListConfig,
): MediaModels<AIGatewayImageModel.Type> {
  const cache = config.imageModelCache;
  return mediaModels(config, {
    cached: ({ cacheIdentifier, type }) =>
      type === "openrouter" ? cache?.read(cacheIdentifier) : "kept",
    firstURI: firstImageModelURI,
    list: (each) =>
      listImageModels(each, {
        cache,
        captureException: config.captureException,
      }),
    makes: makesImages,
  });
}

/** The connections that make videos, with their models. */
export function videoModels(
  config: ModelListConfig,
): MediaModels<AIGatewayVideoModel.Type> {
  const cache = config.videoModelCache;
  return mediaModels(config, {
    cached: ({ cacheIdentifier, type }) =>
      type === "openrouter" || type === "vercel"
        ? cache?.read(cacheIdentifier)
        : "kept",
    firstURI: firstVideoModelURI,
    list: (each) =>
      listVideoModels(each, {
        cache,
        captureException: config.captureException,
      }),
    makes: makesVideo,
  });
}
