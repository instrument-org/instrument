import { liveRead } from "@instrument-org/workspace/electron";
import { startAuthCallbackServer } from "@/electron-main/auth/server";
import { captureServerException } from "@/electron-main/lib/capture-server-exception";
import { canSaveKeys, KEYS_NOT_SAVABLE } from "@/electron-main/lib/key-file";
import {
  cancelOpenRouterConnect,
  connectOpenRouter,
} from "@/electron-main/lib/openrouter-connect";
import {
  getAIProviderConfigs,
  getAllAIProviderConfigs,
} from "@/electron-main/lib/get-ai-provider-configs";
import { recordPersonAction } from "@/electron-main/lib/actions";
import { forgetImageModelOf } from "@/electron-main/lib/image-model";
import { forgetVideoModelOf } from "@/electron-main/lib/video-model";
import { setDefaultModel } from "@/electron-main/lib/set-default-model";
import { hostClient } from "@/electron-main/lib/workspace-host-client";
import { base } from "@/electron-main/rpc/base";
import { ClientAIProviderConfigSchema } from "@/shared/schemas/provider";
import {
  AIGatewayProviderConfig,
  baseURLWithDefault,
  CHAT_CONTEXT_LENGTH_FLOOR,
  fetchCredits,
  fetchLocalContextLength,
  getAllProviderMetadata,
  getProviderMetadata,
  imageModelNames,
  ProviderMetadataSchema,
  verifyAPIKey,
  videoModelNames,
} from "@instrument-org/ai-gateway/electron";
import {
  AI_GATEWAY_API_KEY_NOT_NEEDED,
  type AIProviderConfigId,
  AIProviderConfigIdSchema,
  APP_DOMAIN,
  OUR_PROVIDER_CONFIG,
} from "@instrument-org/shared";
import { call, eventIterator } from "@orpc/server";
import { hasKeyring } from "@/electron-main/lib/keyring";
import { safeStorage } from "electron";
import ms from "ms";
import { ulid } from "ulid";
import { z } from "zod";

import {
  getDisabledProviderConfigIds,
  getProviderConfigsStore,
  setProviderConfigEnabled,
} from "../../stores/workspace/provider-configs";
import { cacheMiddleware } from "../middleware/cache";
import { publisher } from "../publisher";

const list = base.output(z.array(ClientAIProviderConfigSchema)).handler(() => {
  const providersStore = getProviderConfigsStore();
  return providersStore.get("providers").map(({ apiKey, ...provider }) => ({
    ...provider,
    maskedApiKey:
      apiKey && apiKey !== AI_GATEWAY_API_KEY_NOT_NEEDED
        ? `${apiKey.slice(0, 4)}${"·".repeat(28)}${apiKey.slice(-4)}`
        : "",
  }));
});

/**
 * Saves the providers `change` makes of the ones saved now. Every write of
 * the list goes through here, since adding or replacing a key waits on the
 * network and a list read before that puts back what changed meanwhile.
 */
function saveProviders(
  change: (
    saved: AIGatewayProviderConfig.Type[],
  ) => AIGatewayProviderConfig.Type[],
) {
  const providersStore = getProviderConfigsStore();
  providersStore.set("providers", change(providersStore.get("providers")));
}

const remove = base
  .input(z.object({ id: AIProviderConfigIdSchema }))
  .handler(({ errors, input }) => {
    const providersStore = getProviderConfigsStore();

    const providerConfig = providersStore
      .get("providers")
      .find((p) => p.id === input.id);

    if (!providerConfig) {
      throw errors.NOT_FOUND({ message: "Provider not found" });
    }

    saveProviders((saved) => saved.filter((p) => p.id !== input.id));
    setProviderConfigEnabled(input.id, true);
    forgetImageModelOf(providerConfig);
    forgetVideoModelOf(providerConfig);
    recordPersonAction({
      did: "removed",
      kind: "account",
      name: getProviderMetadata(providerConfig.type).name,
    });
  });

/**
 * Turns a connection off without removing it, or back on. Instrument's own
 * has no switch: signing out is how it stops. A Grok account back on is a
 * plan X's search runs on again, so X hears of it, which answers a card row
 * waiting on the plan (`grokPlanSwitchedOnHere`).
 */
const setEnabled = base
  .input(z.object({ enabled: z.boolean(), id: AIProviderConfigIdSchema }))
  .handler(async ({ errors, input }) => {
    if (
      input.id === OUR_PROVIDER_CONFIG.id ||
      (!input.enabled &&
        !getAllAIProviderConfigs().some((config) => config.id === input.id))
    ) {
      throw errors.NOT_FOUND({ message: "Provider not found" });
    }
    setProviderConfigEnabled(input.id, input.enabled);
    const turned = getAllAIProviderConfigs().find(
      (config) => config.id === input.id,
    );
    if (turned) {
      recordPersonAction({
        did: input.enabled ? "turned on" : "turned off",
        kind: "account",
        name: getProviderMetadata(turned.type).name,
      });
    }
    if (
      input.enabled &&
      getAIProviderConfigs().some(
        (config) => config.id === input.id && config.type === "grok-account",
      )
    ) {
      // In the chain, so a workspace not started yet is caught below as
      // telling X failing.
      await Promise.resolve()
        .then(() =>
          hostClient().internal.appConnections.grokPlanSwitchedOnHere(),
        )
        .catch((error: unknown) => {
          captureServerException(
            new Error("Telling X a Grok account is back on failed", {
              cause: error,
            }),
            { area: "auth" },
          );
        });
    }
  });

const disabled = base
  .output(z.array(AIProviderConfigIdSchema))
  .handler(() => [...getDisabledProviderConfigIds()]);

/**
 * Renames a saved key's connection, or replaces its key in place: the id stays,
 * so chats and the default model on it carry on with the new key. A new key is
 * checked with the provider first unless `skipValidation`.
 */
const update = base
  .errors({ BAD_REQUEST: {} })
  .input(
    z.object({
      apiKey: z.string().trim().min(1).optional(),
      displayName: z.string().optional(),
      id: AIProviderConfigIdSchema,
      skipValidation: z.boolean().optional(),
    }),
  )
  .handler(async ({ errors, input }) => {
    const providersStore = getProviderConfigsStore();
    const existingConfig = providersStore
      .get("providers")
      .find((c) => c.id === input.id);
    if (!existingConfig) {
      throw errors.NOT_FOUND({ message: "Provider not found" });
    }
    if (input.apiKey !== undefined) {
      if (!canSaveKeys()) {
        throw errors.BAD_REQUEST({ message: KEYS_NOT_SAVABLE });
      }
      if (!input.skipValidation) {
        const result = await verifyAPIKey({
          ...existingConfig,
          apiKey: input.apiKey,
        });
        if (!result.ok) {
          throw errors.UNAUTHORIZED({
            cause: result.error,
            message: result.error.message,
          });
        }
      }
    }

    saveProviders((saved) =>
      saved.map((config) =>
        config.id === input.id
          ? {
              ...config,
              ...(input.apiKey !== undefined && { apiKey: input.apiKey }),
              displayName: input.displayName,
            }
          : config,
      ),
    );
  });

/** Why a config of this type can't take this name, when one already has it. */
function duplicateNameMessage({
  displayName,
  type,
}: Pick<AIGatewayProviderConfig.Type, "displayName" | "type">) {
  const taken = getProviderConfigsStore()
    .get("providers")
    .some((p) => p.type === type && p.displayName === displayName);
  return taken
    ? displayName
      ? `You already have a provider named “${displayName}”.`
      : `You already added ${getProviderMetadata(type).name}. Name this one to tell them apart.`
    : undefined;
}

const create = base
  .errors({ BAD_REQUEST: {} })
  .input(
    z.object({
      config: AIGatewayProviderConfig.Schema.omit({
        cacheIdentifier: true,
        id: true,
      }),
      skipValidation: z.boolean().optional(),
    }),
  )
  .handler(async ({ errors, input: { config: newConfig, skipValidation } }) => {
    // Without a keyring the key would last only until quit.
    if (!canSaveKeys()) {
      throw errors.BAD_REQUEST({ message: KEYS_NOT_SAVABLE });
    }
    const duplicateName = duplicateNameMessage(newConfig);
    if (duplicateName) {
      throw errors.BAD_REQUEST({ message: duplicateName });
    }

    const providerMetadata = getProviderMetadata(newConfig.type);

    if (!providerMetadata.requiresAPIKey) {
      const newConfigBaseURL = baseURLWithDefault(newConfig);
      const duplicateProviderByBaseURL = getProviderConfigsStore()
        .get("providers")
        .find((p) => {
          const existingBaseURL = baseURLWithDefault(p);
          return (
            p.type === newConfig.type && existingBaseURL === newConfigBaseURL
          );
        });

      if (duplicateProviderByBaseURL) {
        throw errors.BAD_REQUEST({
          message: `You already added ${providerMetadata.name} at ${newConfigBaseURL}.`,
        });
      }
    }

    if (!skipValidation) {
      const result = await verifyAPIKey(newConfig);

      if (!result.ok) {
        throw errors.UNAUTHORIZED({
          cause: result.error,
          message: result.error.message,
        });
      }
    }

    const configToSave = {
      ...newConfig,
      // OpenRouter uses `user` for per-client cache keys; keep one stable id per config.
      // Prefix with app domain so their dashboard shows which product it is, not a bare uuid.
      cacheIdentifier: `${APP_DOMAIN}-${crypto.randomUUID()}`,
      id: AIProviderConfigIdSchema.parse(ulid()),
    };

    saveProviders((saved) => [...saved, configToSave]);
    recordPersonAction({
      did: "added",
      kind: "account",
      name: providerMetadata.name,
    });
    void setDefaultModel({ replacing: "nothing" });

    // A server on this computer runs a model with whatever window it was
    // loaded with, often far smaller than a chat's first request.
    const contextLength =
      !providerMetadata.requiresAPIKey || newConfig.type === "openai-compatible"
        ? await fetchLocalContextLength(newConfig)
        : undefined;
    return {
      contextTooSmall:
        contextLength !== undefined && contextLength < CHAT_CONTEXT_LENGTH_FLOOR
          ? { needed: CHAT_CONTEXT_LENGTH_FLOOR, reported: contextLength }
          : undefined,
      id: configToSave.id,
    };
  });

/**
 * Adds OpenRouter by having OpenRouter create a key in the browser rather than
 * by a pasted one, with the name and base URL the form holds. Answers how it
 * ended: with the provider added, or with what went wrong when it failed.
 */
const connectOpenRouterProvider = base
  .input(
    z.object({
      baseURL: z.string().optional(),
      displayName: z.string().optional(),
    }),
  )
  .handler(
    async ({
      context,
      input,
    }): Promise<
      | { error: string; outcome: "failed" }
      | { id: AIProviderConfigId; outcome: "connected" }
      | { outcome: "canceled" | "declined" }
    > => {
      try {
        // Checked before the browser opens, so a name or a key that can't be
        // saved never costs a key on OpenRouter.
        if (!canSaveKeys()) {
          return { error: KEYS_NOT_SAVABLE, outcome: "failed" };
        }
        const duplicateName = duplicateNameMessage({
          displayName: input.displayName,
          type: "openrouter",
        });
        if (duplicateName) {
          return { error: duplicateName, outcome: "failed" };
        }
        const server = await startAuthCallbackServer();
        if (!server) {
          throw new Error("The sign-in callback server isn't running");
        }
        let added: AIProviderConfigId | undefined;
        const { outcome } = await connectOpenRouter({
          callbackPort: server.port,
          // The first config takes the provider's own name, which says
          // nothing on OpenRouter's keys page.
          keyLabel:
            input.displayName === getProviderMetadata("openrouter").name
              ? undefined
              : input.displayName,
          // The key was just created for this, so checking it again would only
          // race OpenRouter's own propagation.
          save: async (apiKey) => {
            const { id } = await call(
              create,
              {
                config: { ...input, apiKey, type: "openrouter" },
                skipValidation: true,
              },
              { context },
            );
            added = id;
          },
        });
        if (outcome !== "connected") {
          return { outcome };
        }
        if (!added) {
          throw new Error("OpenRouter connected without saving its key");
        }
        return { id: added, outcome };
      } catch (error) {
        captureServerException(
          new Error("Connecting OpenRouter failed", { cause: error }),
          { area: "auth" },
        );
        return {
          error:
            error instanceof Error
              ? error.message
              : "Couldn't connect OpenRouter",
          outcome: "failed",
        };
      }
    },
  );

const cancelConnectOpenRouter = base.handler(() => {
  cancelOpenRouterConnect();
});

const credits = base
  .use(async ({ next }) => {
    return next({
      context: {
        cacheTTL: ms("30 seconds"),
      },
    });
  })
  .use(cacheMiddleware)
  .errors({ FETCH_FAILED: {} })
  .input(z.object({ id: AIProviderConfigIdSchema }))
  .output(
    z.object({
      credits: z.object({ remaining: z.number() }),
    }),
  )
  .handler(async ({ errors, input }) => {
    const providersStore = getProviderConfigsStore();
    const providerConfig = providersStore
      .get("providers")
      .find((p) => p.id === input.id);

    if (!providerConfig) {
      throw errors.NOT_FOUND();
    }

    const result = await fetchCredits(providerConfig);
    if (!result.ok) {
      throw errors.FETCH_FAILED({ message: result.error.message });
    }

    return {
      credits: result.value,
    };
  });

const live = {
  disabled: base
    .output(eventIterator(z.array(AIProviderConfigIdSchema)))
    .handler(async function* ({ context, signal }) {
      yield* liveRead({
        changes: [publisher.subscribe("provider-config.updated", { signal })],
        read: () => call(disabled, {}, { context, signal }),
      });
    }),
  list: base
    .output(eventIterator(z.array(ClientAIProviderConfigSchema)))
    .handler(async function* ({ context, signal }) {
      yield* liveRead({
        changes: [publisher.subscribe("provider-config.updated", { signal })],
        read: () => call(list, {}, { context, signal }),
      });
    }),
};

const safeStorageInfo = base
  .output(
    z.object({
      backend: z.string().nullable(),
      isAvailable: z.boolean(),
    }),
  )
  .handler(async () => {
    const isAvailable = await hasKeyring();
    const backend =
      process.platform === "linux"
        ? safeStorage.getSelectedStorageBackend()
        : null;

    return {
      backend,
      isAvailable,
    };
  });

const MediaModelNamesSchema = z.object({
  hasMore: z.boolean(),
  names: z.array(z.string()),
});

const listMetadata = base
  .output(
    z.array(
      ProviderMetadataSchema.extend({
        /** What a key makes images and videos with, for the kinds it makes. */
        mediaModels: z.object({
          image: MediaModelNamesSchema.optional(),
          video: MediaModelNamesSchema.optional(),
        }),
      }),
    ),
  )
  .handler(() =>
    getAllProviderMetadata().map((metadata) => ({
      ...metadata,
      mediaModels: {
        image: imageModelNames(metadata.type),
        video: videoModelNames(metadata.type),
      },
    })),
  );

export const providerConfig = {
  cancelConnectOpenRouter,
  connectOpenRouter: connectOpenRouterProvider,
  create,
  credits,
  list,
  live,
  metadata: {
    list: listMetadata,
  },
  remove,
  safeStorageInfo,
  setEnabled,
  update,
};
