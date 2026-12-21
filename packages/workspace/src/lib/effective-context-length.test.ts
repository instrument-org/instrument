import { AIGatewayModel } from "@instrument-org/ai-gateway";
import { applyServedModelDetails } from "@instrument-org/ai-gateway/model-details";
import { beforeEach, describe, expect, it } from "vitest";

import { effectiveContextLength } from "./effective-context-length";

function grok(extra: Record<string, unknown> = {}): AIGatewayModel.Type {
  const params = { provider: "grok-account", providerConfigId: "pc_1" };
  return AIGatewayModel.Schema.parse({
    author: "x-ai",
    canonicalId: "grok-4.7",
    features: ["inputText", "outputText"],
    name: "Grok 4.7",
    params,
    providerId: "grok-4.7",
    providerName: "Grok",
    tags: [],
    uri: "x-ai/grok-4.7?provider=grok-account&providerConfigId=pc_1",
    ...extra,
  });
}

beforeEach(() => {
  applyServedModelDetails({
    details: {
      "x-ai": { "grok-4.7": { contextLength: 2_000_000, inputs: [] } },
    },
  });
});

describe("effectiveContextLength", () => {
  it("takes the served window for a model whose list gives none", () => {
    expect(effectiveContextLength(grok())).toBe(2_000_000);
  });

  it("keeps the list's own window over the served one", () => {
    expect(effectiveContextLength(grok({ contextLength: 256_000 }))).toBe(
      256_000,
    );
  });
});
