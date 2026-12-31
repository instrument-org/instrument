import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import {
  CHATGPT_ACCOUNT_PROVIDER_CONFIG,
  AIProviderConfigIdSchema,
} from "@instrument-org/shared";
import { expect, it } from "vitest";

import { NO_MODELS } from "../test/helpers/no-models";
import { selectImageModel } from "./select-media-model";

const CHOSEN = "chatgpt-account-a";

it.each([
  { others: [], signedOut: true, whose: "ChatGPT is signed out or turned off" },
  { others: [], signedOut: false, whose: "ChatGPT isn’t connected" },
  {
    others: ["chatgpt-account-b"],
    signedOut: true,
    whose: "its ChatGPT account is signed out or turned off",
  },
  {
    others: ["chatgpt-account-b"],
    signedOut: false,
    whose: "its ChatGPT account isn’t connected",
  },
])(
  "says $whose with $others.length other accounts on",
  async ({ others, signedOut, whose }) => {
    const selected = await selectImageModel({
      ...NO_MODELS,
      getAIProviderConfigs: () =>
        others.map((id) => ({
          ...CHATGPT_ACCOUNT_PROVIDER_CONFIG,
          apiKey: "token",
          cacheIdentifier: id,
          id: AIProviderConfigIdSchema.parse(id),
        })),
      imageModelURI: () =>
        Promise.resolve(
          AIGatewayModelURI.Schema.parse(
            `openai/gpt-image-2?provider=chatgpt-account&providerConfigId=${CHOSEN}`,
          ),
        ),
      modelRoutes: {
        read: () => ({}),
        remember: () => undefined,
        unavailable: () => new Set(signedOut ? [CHOSEN] : []),
      },
    });
    expect(selected._unsafeUnwrapErr().message).toContain(`${whose}.`);
  },
);
