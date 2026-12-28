import {
  AIGatewayModel,
  applyServedModelSettings,
  modelChoicesFor,
} from "@instrument-org/ai-gateway";
import { afterEach, describe, expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";
import { nextInboxBatch } from "../../../test/helpers/inbox-batch";
import { getWorkspaceConfig } from "../../workspace-config";
import { createMockServices } from "../../../test/helpers/mock-services";

function context(): WorkspaceRPCContext {
  return {
    hasStarted: true,
    services: createMockServices(),
    workspaceConfig: getWorkspaceConfig(),
    // Nothing here reads the actor, so the cast spares the test booting a
    // workspace machine it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
}

/** A model on a person's own OpenAI key. */
const keyed = AIGatewayModel.Schema.parse({
  author: "openai",
  canonicalId: "some-model",
  features: ["inputText", "outputText"],
  name: "Some Model",
  params: { provider: "openai", providerConfigId: "pc_1" },
  providerId: "some-model",
  providerName: "OpenAI",
  tags: [],
  uri: "openai/some-model?provider=openai&providerConfigId=pc_1",
});

afterEach(() => {
  applyServedModelSettings({ connections: {} });
});

describe("the served model settings main tells the host", () => {
  it("are what the host offers and asks for on a model from a key", async () => {
    const { internal } = hostClientInProcess(context());
    expect(modelChoicesFor(keyed)?.efforts ?? []).toEqual([]);

    await internal.inbox.post(
      nextInboxBatch([
        {
          document: {
            connections: {
              openai: {
                models: { "some-model": { efforts: ["low", "high"] } },
              },
            },
          },
          type: "applyServedModelSettings",
        },
      ]),
    );

    expect(modelChoicesFor(keyed)?.efforts.map(({ id }) => id)).toEqual([
      "low",
      "high",
    ]);
  });
});
