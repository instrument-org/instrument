import { AIGatewayModel, AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { type AIProviderType } from "@instrument-org/shared";
import { describe, expect, it } from "vitest";

import { listedModelsOf } from "./listed-models";

const uriOf = (canonicalId: string, type: AIProviderType, configId: string) =>
  AIGatewayModelURI.Schema.parse(
    `${type}/${canonicalId}?provider=${type}&providerConfigId=${configId}`,
  );

function model(
  canonicalId: string,
  type: AIProviderType,
  configId: string,
  restricted = false,
) {
  return AIGatewayModel.Schema.parse({
    author: type,
    canonicalId,
    features: ["inputText", "outputText", "tools"],
    name: `${canonicalId} name`,
    params: { provider: type, providerConfigId: configId },
    providerId: `${type}/${canonicalId}`,
    providerName: type,
    ...(restricted && {
      restricted: { message: "Not on this plan.", reason: "plan" },
    }),
    tags: [],
    uri: uriOf(canonicalId, type, configId),
  });
}

describe("listedModelsOf", () => {
  it("lists each kind and model once, without the ones the account may not run, marking the default by kind and model", () => {
    expect(
      listedModelsOf(
        [
          model("sonnet", "anthropic", "key-a"),
          model("sonnet", "anthropic", "key-b"),
          model("gpt", "openai", "key-c", true),
          model("haiku", "anthropic", "key-a"),
        ],
        uriOf("sonnet", "anthropic", "key-b"),
      ),
    ).toMatchObject([
      {
        connections: ["key-a", "key-b"],
        default: true,
        id: "sonnet",
        name: "sonnet name",
        provider: "anthropic",
      },
      {
        connections: ["key-a"],
        id: "haiku",
        name: "haiku name",
        provider: "anthropic",
      },
    ]);
  });

  it("marks the newer release of a default its connection dropped", () => {
    expect(
      listedModelsOf(
        [
          model("claude-sonnet-5.6", "anthropic", "key-a"),
          model("claude-opus-5.6", "anthropic", "key-a"),
        ],
        uriOf("claude-opus-5.5", "anthropic", "key-a"),
      )
        .filter((listed) => listed.default)
        .map((listed) => listed.id),
    ).toEqual(["claude-opus-5.6"]);
  });

  it("carries what the picker shows of a model, and nothing of its connection but its id", () => {
    const [listed] = listedModelsOf(
      [{ ...model("sonnet", "anthropic", "key-a"), contextLength: 200_000 }],
      undefined,
    );
    expect(listed).toMatchObject({
      author: "anthropic",
      contextLength: 200_000,
      details: expect.any(Object),
      features: ["inputText", "outputText", "tools"],
      tags: [],
    });
    expect(JSON.stringify(listed)).not.toMatch(/providerName|params|uri/);
  });
});
