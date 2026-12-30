import {
  baseURLWithDefault,
  CHAT_CONTEXT_LENGTH_FLOOR,
  fetchCredits,
  fetchLocalContextLength,
  getProviderMetadata,
  verifyAPIKey,
} from "@instrument-org/ai-gateway";
import { AIGatewayProviderConfig } from "@instrument-org/ai-gateway/schemas";
import {
  AI_GATEWAY_API_KEY_NOT_NEEDED,
  AIProviderConfigIdSchema,
  APP_DOMAIN,
  KEYS_NOT_SAVABLE,
  OUR_PROVIDER_CONFIG,
} from "@instrument-org/shared";
import { eventIterator } from "@orpc/server";
import { ulid } from "ulid";
import { z } from "zod";

import { recordAction } from "../../lib/actions/log";
import { grokPlanSwitchedOnHere } from "../../lib/apps/x-app";
import { liveRead } from "../live-read";
import { setDefaultModel } from "../../lib/model-access/default-model";
import { forgetMediaModelsOf } from "../../lib/model-access/media-model";
import {
  disabledConnectionIds,
  keyConnections,
  saveProviderConnections,
  setConnectionEnabled,
} from "../../lib/model-access/provider-connections";
import { base } from "../base";
import { publisher } from "../publisher";
import { type ModelAccess } from "../../lib/model-access/model-access";
import { report } from "../../lib/reporter";

/** A saved key's connection as a window sees it: its key masked. */
const KeyConnectionSchema = AIGatewayProviderConfig.Schema.omit({
  apiKey: true,
}).extend({ maskedApiKey: z.string() });

/** The errors a saved key's routes answer with, beyond the workspace's own. */
const KEY_ERRORS = {
  BAD_REQUEST: {},
  FETCH_FAILED: {},
  UNAUTHORIZED: {},
} as const;

const keyBase = base.errors(KEY_ERRORS);

function maskedKey(apiKey: string): string {
  return apiKey && apiKey !== AI_GATEWAY_API_KEY_NOT_NEEDED
    ? `${apiKey.slice(0, 4)}${"·".repeat(28)}${apiKey.slice(-4)}`
    : "";
}

function listKeys() {
  return keyConnections().map(({ apiKey, ...connection }) => ({
    ...connection,
    maskedApiKey: maskedKey(apiKey),
  }));
}

/** Whether there is a keyring to keep a key with, without which it would last only until quit. */
async function canSaveKeys({
  keyFiles,
}: Pick<ModelAccess, "keyFiles">): Promise<boolean> {
  return (await keyFiles?.canSave()) ?? false;
}

/** Saves a change to the keys, or answers why it wasn't kept, in words a person can read. */
async function saveKeys(
  change: Parameters<typeof saveProviderConnections>[0],
): Promise<string | undefined> {
  try {
    return (await saveProviderConnections(change))
      ? undefined
      : KEYS_NOT_SAVABLE;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Why a key of this type can't take this name, when one already has it. */
function duplicateNameMessage({
  displayName,
  type,
}: Pick<AIGatewayProviderConfig.Type, "displayName" | "type">) {
  const taken = keyConnections().some(
    (each) => each.type === type && each.displayName === displayName,
  );
  return taken
    ? displayName
      ? `You already have a provider named “${displayName}”.`
      : `You already added ${getProviderMetadata(type).name}. Name this one to tell them apart.`
    : undefined;
}

/** Every connection there is, turned off or not. */
function allConnections(
  models: Pick<ModelAccess, "allAIProviderConfigs" | "getAIProviderConfigs">,
) {
  return models.allAIProviderConfigs?.() ?? models.getAIProviderConfigs();
}

const list = base.output(z.array(KeyConnectionSchema)).handler(listKeys);

const disabled = base
  .output(z.array(AIProviderConfigIdSchema))
  .handler(() =>
    [...disabledConnectionIds()].map((id) =>
      AIProviderConfigIdSchema.parse(id),
    ),
  );

const remove = keyBase
  .input(z.object({ id: AIProviderConfigIdSchema }))
  .handler(async ({ context, errors, input }) => {
    const removed = keyConnections().find(({ id }) => id === input.id);
    if (!removed) {
      throw errors.NOT_FOUND({ message: "Provider not found" });
    }
    const notSaved = await saveKeys(({ disabled: off, keys }) => ({
      disabled: off.filter((id) => id !== input.id),
      keys: keys.filter(({ id }) => id !== input.id),
    }));
    if (notSaved) {
      throw errors.BAD_REQUEST({ message: notSaved });
    }
    await forgetMediaModelsOf(context.services.models, removed);
    recordAction({
      did: "removed",
      kind: "account",
      name: getProviderMetadata(removed.type).name,
    });
  });

/**
 * Turns a connection off without removing it, or back on: a saved key or
 * an account. Instrument's own has no switch: signing out is how it stops.
 * A Grok account back on is a plan X's search runs on again, so X hears of
 * it, which answers a card row waiting on the plan (`grokPlanSwitchedOnHere`).
 */
const setEnabled = base
  .input(z.object({ enabled: z.boolean(), id: AIProviderConfigIdSchema }))
  .handler(async ({ context, errors, input }) => {
    const { apps, models } = context.services;
    const turned = allConnections(models).find(({ id }) => id === input.id);
    if (input.id === OUR_PROVIDER_CONFIG.id || (!input.enabled && !turned)) {
      throw errors.NOT_FOUND({ message: "Provider not found" });
    }
    await setConnectionEnabled(input.id, input.enabled);
    if (turned) {
      recordAction({
        did: input.enabled ? "turned on" : "turned off",
        kind: "account",
        name: getProviderMetadata(turned.type).name,
      });
    }
    if (input.enabled && turned?.type === "grok-account") {
      await grokPlanSwitchedOnHere(apps).catch((error: unknown) => {
        report(
          new Error("Telling X a Grok account is back on failed", {
            cause: error,
          }),
          { area: "auth" },
        );
      });
    }
  });

/**
 * Renames a saved key's connection, or replaces its key in place: the id
 * stays, so chats and the default model on it carry on with the new key. A
 * new key is checked with the provider first unless `skipValidation`.
 */
const update = keyBase
  .input(
    z.object({
      apiKey: z.string().trim().min(1).optional(),
      displayName: z.string().optional(),
      id: AIProviderConfigIdSchema,
      skipValidation: z.boolean().optional(),
    }),
  )
  .handler(async ({ context, errors, input }) => {
    const existing = keyConnections().find(({ id }) => id === input.id);
    if (!existing) {
      throw errors.NOT_FOUND({ message: "Provider not found" });
    }
    if (input.apiKey !== undefined) {
      if (!(await canSaveKeys(context.services.models))) {
        throw errors.BAD_REQUEST({ message: KEYS_NOT_SAVABLE });
      }
      if (!input.skipValidation) {
        const result = await verifyAPIKey({
          ...existing,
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
    // Read again, since the check above waits on the network.
    const notSaved = await saveKeys(({ disabled: off, keys }) => ({
      disabled: off,
      keys: keys.map((each) =>
        each.id === input.id
          ? {
              ...each,
              ...(input.apiKey !== undefined && { apiKey: input.apiKey }),
              displayName: input.displayName,
            }
          : each,
      ),
    }));
    if (notSaved) {
      throw errors.BAD_REQUEST({ message: notSaved });
    }
  });

const create = keyBase
  .input(
    z.object({
      config: AIGatewayProviderConfig.Schema.omit({
        cacheIdentifier: true,
        id: true,
      }),
      skipValidation: z.boolean().optional(),
    }),
  )
  .handler(
    async ({
      context,
      errors,
      input: { config: newConfig, skipValidation },
    }) => {
      if (!(await canSaveKeys(context.services.models))) {
        throw errors.BAD_REQUEST({ message: KEYS_NOT_SAVABLE });
      }
      const duplicateName = duplicateNameMessage(newConfig);
      if (duplicateName) {
        throw errors.BAD_REQUEST({ message: duplicateName });
      }
      const providerMetadata = getProviderMetadata(newConfig.type);
      if (!providerMetadata.requiresAPIKey) {
        const newBaseURL = baseURLWithDefault(newConfig);
        if (
          keyConnections().some(
            (each) =>
              each.type === newConfig.type &&
              baseURLWithDefault(each) === newBaseURL,
          )
        ) {
          throw errors.BAD_REQUEST({
            message: `You already added ${providerMetadata.name} at ${newBaseURL}.`,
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

      const saved = {
        ...newConfig,
        // OpenRouter uses `user` for per-client cache keys; keep one stable
        // id per config. Prefixed with the app's domain so their dashboard
        // shows which product it is, not a bare uuid.
        cacheIdentifier: `${APP_DOMAIN}-${crypto.randomUUID()}`,
        id: AIProviderConfigIdSchema.parse(ulid()),
      };
      const notSaved = await saveKeys(({ disabled: off, keys }) => ({
        disabled: off,
        keys: [...keys, saved],
      }));
      if (notSaved) {
        throw errors.BAD_REQUEST({ message: notSaved });
      }
      recordAction({
        did: "added",
        kind: "account",
        name: providerMetadata.name,
      });
      void setDefaultModel(context.services.models, {
        replacing: "nothing",
      }).catch(report);

      // A server on this computer runs a model with whatever window it was
      // loaded with, often far smaller than a chat's first request.
      const contextLength =
        !providerMetadata.requiresAPIKey ||
        newConfig.type === "openai-compatible"
          ? await fetchLocalContextLength(newConfig)
          : undefined;
      return {
        contextTooSmall:
          contextLength !== undefined &&
          contextLength < CHAT_CONTEXT_LENGTH_FLOOR
            ? { needed: CHAT_CONTEXT_LENGTH_FLOOR, reported: contextLength }
            : undefined,
        id: saved.id,
      };
    },
  );

/** How long a key's credits answer again without asking the provider. */
const CREDITS_TTL_MS = 30_000;
const creditsRead = new Map<
  string,
  { at: number; credits: { remaining: number } }
>();

const credits = keyBase
  .input(z.object({ id: AIProviderConfigIdSchema }))
  .output(z.object({ credits: z.object({ remaining: z.number() }) }))
  .handler(async ({ errors, input }) => {
    const connection = keyConnections().find(({ id }) => id === input.id);
    if (!connection) {
      throw errors.NOT_FOUND();
    }
    const read = creditsRead.get(connection.id);
    if (read && Date.now() - read.at < CREDITS_TTL_MS) {
      return { credits: read.credits };
    }
    const result = await fetchCredits(connection);
    if (!result.ok) {
      throw errors.FETCH_FAILED({ message: result.error.message });
    }
    creditsRead.set(connection.id, { at: Date.now(), credits: result.value });
    return { credits: result.value };
  });

/** The saved keys and the connections turned off, as Settings › AI shows them. */
export const providerConfig = {
  create,
  credits,
  disabled,
  list,
  live: {
    disabled: base
      .output(eventIterator(z.array(AIProviderConfigIdSchema)))
      .handler(async function* ({ signal }) {
        yield* liveRead({
          changes: [publisher.subscribe("connections.changed", { signal })],
          read: () =>
            Promise.resolve(
              [...disabledConnectionIds()].map((id) =>
                AIProviderConfigIdSchema.parse(id),
              ),
            ),
        });
      }),
    list: base
      .output(eventIterator(z.array(KeyConnectionSchema)))
      .handler(async function* ({ signal }) {
        yield* liveRead({
          changes: [publisher.subscribe("connections.changed", { signal })],
          read: () => Promise.resolve(listKeys()),
        });
      }),
  },
  remove,
  setEnabled,
  update,
};
