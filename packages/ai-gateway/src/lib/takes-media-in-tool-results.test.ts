import { type AIProviderType } from "@instrument-org/shared";
import { describe, expect, it } from "vitest";

import { AIGatewayModel } from "../schemas/model";
import { takesMediaInToolResults } from "./takes-media-in-tool-results";

describe("takesMediaInToolResults", () => {
  it.each([
    // One provider, whose endpoint depends on the model.
    ["opencode-zen", "claude-sonnet-5-5", true],
    ["opencode-zen", "minimax-m3", false],
    ["grok-account", "grok-4.7", true],
    ["groq", "grok-4.7", false],
  ] satisfies [AIProviderType, string, boolean][])(
    "for %s serving %s is %s",
    (provider, modelId, expected) => {
      expect(
        takesMediaInToolResults({
          params: { provider } as AIGatewayModel.Type["params"], // only what is read
          providerId: AIGatewayModel.ProviderIdSchema.parse(modelId),
        }),
      ).toBe(expected);
    },
  );
});
