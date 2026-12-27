import { startAuthCallbackServer } from "@/electron-main/auth/server";
import { captureServerException } from "@/electron-main/lib/capture-server-exception";
import { canSaveKeys, KEYS_NOT_SAVABLE } from "@/electron-main/lib/key-file";
import {
  cancelOpenRouterConnect,
  connectOpenRouter,
} from "@/electron-main/lib/openrouter-connect";
import { getAllAIProviderConfigs } from "@/electron-main/lib/get-ai-provider-configs";
import { hostClient } from "@/electron-main/lib/workspace-host-client";
import { base } from "@/electron-main/rpc/base";
import {
  type AIGatewayProviderConfig,
  getAllProviderMetadata,
  getProviderMetadata,
  imageModelNames,
  ProviderMetadataSchema,
  videoModelNames,
} from "@instrument-org/ai-gateway/electron";
import { type AIProviderConfigId } from "@instrument-org/shared";
import { hasKeyring } from "@/electron-main/lib/keyring";
import { safeStorage } from "electron";
import { z } from "zod";

/** Why a key of this type can't take this name, when one already has it. */
function duplicateNameMessage({
  displayName,
  type,
}: Pick<AIGatewayProviderConfig.Type, "displayName" | "type">) {
  const taken = getAllAIProviderConfigs().some(
    (each) => each.type === type && each.displayName === displayName,
  );
  return taken
    ? displayName
      ? `You already have a provider named “${displayName}”.`
      : `You already added ${getProviderMetadata(type).name}. Name this one to tell them apart.`
    : undefined;
}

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
            const { id } = await hostClient().workspace.providerConfig.create({
              config: { ...input, apiKey, type: "openrouter" },
              skipValidation: true,
            });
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

/**
 * What adding a key takes from main: OpenRouter's browser flow, which
 * comes back to main's sign-in callback server, the keyring, and the
 * providers there are. The saved keys themselves are the host's
 * (`workspace.providerConfig`).
 */
export const providerConfig = {
  cancelConnectOpenRouter,
  connectOpenRouter: connectOpenRouterProvider,
  metadata: {
    list: listMetadata,
  },
  safeStorageInfo,
};
