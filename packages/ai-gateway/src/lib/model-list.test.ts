import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import { expect, it } from "vitest";

import { AIGatewayProviderConfig } from "../schemas/provider-config";
import { modelListOf } from "./model-list";

it.each([
  ["its provider's", undefined, "https://platform.claude.com/spending/billing"],
  ["another server's", "https://ai.example.com", undefined],
])("links a key to its balance at %s address", (_, baseURL, billingURL) => {
  const config = AIGatewayProviderConfig.Schema.parse({
    apiKey: "not-a-key",
    baseURL,
    cacheIdentifier: "key",
    id: AIProviderConfigIdSchema.parse("key"),
    type: "anthropic",
  });
  const { connections } = modelListOf({
    models: [],
    providers: [config],
    routes: {},
  });
  expect(connections[0]?.billingURL).toBe(billingURL);
});
