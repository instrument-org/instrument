import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import { type WorkspaceRPCContext } from "../../../rpc/base";
import { AbsolutePathSchema } from "../../../schemas/paths";
import { hostClientInProcess } from "../../../test/helpers/host-client-in-process";
import { withTempDir } from "../../../test/helpers/temp-dir";
import { loadModelPicks } from "../../settings/model-picks";
import { getWorkspaceConfig, setWorkspaceConfig } from "../../workspace-config";

const config = getWorkspaceConfig();
const dir = withTempDir("host-models");

afterEach(() => {
  setWorkspaceConfig(config);
});

it.each([
  {
    ask: (models: Models) =>
      models.endDefaultStandIn({ account: { state: "active", tier: "paid" } }),
    call: "endDefaultStandIn",
  },
  {
    ask: (models: Models) => models.isDefaultChosen({ when: "launch" }),
    call: "isDefaultChosen",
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
    const read = () => {
      reads.push(isAsked ? "after" : "before");
    };
    const picks = await loadModelPicks({
      ...config,
      userDataDir: AbsolutePathSchema.parse(dir.path),
      workspaceMachineDir: AbsolutePathSchema.parse(
        path.join(dir.path, "machine"),
      ),
    });
    vi.spyOn(picks, "inUse").mockImplementation(() => {
      read();
      return undefined;
    });
    vi.spyOn(picks, "change").mockImplementation(() => {
      read();
      return Promise.resolve(false);
    });
    setWorkspaceConfig({
      ...config,
      getAIProviderConfigs: () => {
        read();
        return [];
      },
      mainConnections: async () => {
        await Promise.resolve();
        isAsked = true;
        return {
          claudeAccountsRead: true,
          providerConfigs: [],
          unavailableProviders: [],
        };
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
