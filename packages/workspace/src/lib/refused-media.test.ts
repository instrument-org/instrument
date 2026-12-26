import { describe, expect, it } from "vitest";

import { StoreId } from "../schemas/store-id";
import { type SessionMessage } from "../schemas/session/message";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { modelAsRefused } from "./refused-media";

describe("modelAsRefused", () => {
  it("takes image input from the model that refused it, and from no other", () => {
    const features = ["inputImage" as const, "inputText" as const];
    const blind = createMockAIGatewayModel({ canonicalId: "blind", features });
    const other = createMockAIGatewayModel({ canonicalId: "other", features });
    const refusal: SessionMessage.WithParts = {
      id: StoreId.newMessageId(),
      metadata: {
        aiGatewayModel: blind,
        createdAt: new Date(0),
        finishReason: "error",
        modelId: blind.canonicalId,
        providerId: blind.params.provider,
        refusedImageInput: true,
        sessionId: StoreId.newSessionId(),
      },
      parts: [],
      role: "assistant",
    };

    expect(modelAsRefused(blind, [refusal]).features).toEqual(["inputText"]);
    expect(modelAsRefused(other, [refusal]).features).toEqual(features);
  });
});
