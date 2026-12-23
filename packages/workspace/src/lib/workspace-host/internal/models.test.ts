import { AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";
import { afterEach, expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { getWorkspaceConfig, setWorkspaceConfig } from "../../workspace-config";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";

const config = getWorkspaceConfig();

afterEach(() => {
  setWorkspaceConfig(config);
});

const MODEL_URI = AIGatewayModelURI.Schema.parse(
  "anthropic/claude-sonnet-4.6?provider=openrouter&providerConfigId=o",
);

it.each([
  {
    ask: (models: Models) =>
      models.endDefaultStandIn({ account: { state: "active", tier: "paid" } }),
    call: "endDefaultStandIn",
  },
  {
    ask: (models: Models) => models.effectiveDefault(),
    call: "effectiveDefault",
  },
  {
    ask: (models: Models) => models.isDefaultChosen({ when: "launch" }),
    call: "isDefaultChosen",
  },
  {
    ask: (models: Models) =>
      models.saveDefaultAsPerson({ modelURI: MODEL_URI }),
    call: "saveDefaultAsPerson",
  },
  {
    ask: (models: Models) => models.setAccountDefault({ provider: "claude" }),
    call: "setAccountDefault",
  },
  {
    ask: (models: Models) => models.setDefault({ replacing: "anything" }),
    call: "setDefault",
  },
])(
  "$call asks main for its connections before it reads the connections or the default",
  async ({ ask }) => {
    const reads: string[] = [];
    let isAsked = false;
    setWorkspaceConfig({
      ...config,
      getAIProviderConfigs: () => {
        reads.push(isAsked ? "after" : "before");
        return [];
      },
      mainConnections: async () => {
        await Promise.resolve();
        isAsked = true;
        return { providerConfigs: [], unavailableProviders: [] };
      },
      storedDefaultModel: {
        read: () => {
          reads.push(isAsked ? "after" : "before");
          return {};
        },
        save: () => Promise.resolve(),
      },
    });
    const context: WorkspaceRPCContext = {
      workspaceConfig: getWorkspaceConfig(),
      // Nothing here reads the actor.
      workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
    };

    await ask(hostClientInProcess(context).internal.models);

    expect(reads.length).toBeGreaterThan(0);
    expect(new Set(reads)).toEqual(new Set(["after"]));
  },
);

type Models = ReturnType<typeof hostClientInProcess>["internal"]["models"];
