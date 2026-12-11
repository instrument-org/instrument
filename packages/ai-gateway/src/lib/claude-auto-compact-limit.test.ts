import { describe, expect, it } from "vitest";

import { AIGatewayModel } from "../schemas/model";
import { AIGatewayModelURI } from "../schemas/model-uri";
import { withClaudeAutoCompactLimit } from "./claude-auto-compact-limit";

function createModel(
  id: string,
  fields: Partial<AIGatewayModel.Type> = {},
): AIGatewayModel.Type {
  const canonicalId = AIGatewayModel.CanonicalIdSchema.parse(id);
  const params = {
    provider: "openrouter" as const,
    providerConfigId:
      AIGatewayModelURI.ParamsSchema.shape.providerConfigId.parse(
        "openrouter-config-id",
      ),
  };
  return {
    author: "test-author",
    canonicalId,
    features: [],
    name: canonicalId,
    params,
    providerId: AIGatewayModel.ProviderIdSchema.parse(id),
    providerName: "Test Provider",
    tags: [],
    uri: AIGatewayModelURI.fromModel({
      author: "test-author",
      canonicalId,
      params,
    }),
    ...fields,
  };
}

describe("withClaudeAutoCompactLimit", () => {
  it.each([
    {
      expected: 367_000,
      fields: { contextLength: 1_000_000 },
      id: "claude-sonnet-5.5",
    },
    { expected: 367_000, fields: {}, id: "claude-fable-5.2" },
    {
      expected: 367_000,
      fields: { contextLength: 1_000_000, maker: "anthropic" },
      id: "claude",
    },
    {
      expected: undefined,
      fields: { contextLength: 200_000 },
      id: "claude-haiku-4.5",
    },
    {
      expected: 500_000,
      fields: { autoCompactTokenLimit: 500_000, contextLength: 1_000_000 },
      id: "claude-opus-5.5",
    },
    {
      expected: undefined,
      fields: { contextLength: 1_050_000 },
      id: "gpt-6.2-sol",
    },
  ])(
    "gives $id with $fields a limit of $expected",
    ({ expected, fields, id }) => {
      expect(
        withClaudeAutoCompactLimit(createModel(id, fields))
          .autoCompactTokenLimit,
      ).toBe(expected);
    },
  );
});
