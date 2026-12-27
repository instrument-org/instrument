import { AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";
import { describe, expect, it, vi } from "vitest";

import {
  getDefaultModelStandsInFor,
  getWorkspaceFeatures,
  getWorkspacePreferences,
  setDefaultModelURI,
  setWorkspaceFeature,
  WorkspacePreferencesSchema,
} from "./preferences";

// The store's file, held in memory.
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceMachineDir: () => "/machine",
}));
vi.mock("@/electron-main/stores/store", () => ({
  default: class {
    private readonly stored = new Map<string, unknown>();
    delete = (key: string) => this.stored.delete(key);
    get = (key: string) => this.stored.get(key);
    onDidAnyChange = () => undefined;
    set = (key: string, value: unknown) => this.stored.set(key, value);
  },
}));

describe("setDefaultModelURI", () => {
  it("forgets the model the last default stood in for", () => {
    const auto = AIGatewayModelURI.Schema.parse(
      "instrument/auto?provider=instrument&providerConfigId=instrument",
    );
    const claude = AIGatewayModelURI.Schema.parse(
      "anthropic/claude-sonnet-5-5?provider=claude-account&providerConfigId=claude-account",
    );
    const gpt = AIGatewayModelURI.Schema.parse(
      "openai/gpt-6.2?provider=chatgpt-account&providerConfigId=chatgpt-account",
    );
    setDefaultModelURI(claude, { standsInFor: auto });
    expect(getDefaultModelStandsInFor()).toBe(auto);

    setDefaultModelURI(gpt);
    expect(getDefaultModelStandsInFor()).toBeUndefined();
  });
});

describe("the choice of suggested messages the workspace reads once", () => {
  it("stays as an earlier build wrote it, and is not made up where there is none", () => {
    expect(
      WorkspacePreferencesSchema.parse({ suggestNextMessage: false }),
    ).toMatchObject({ suggestNextMessage: false });
    expect(WorkspacePreferencesSchema.parse({})).not.toHaveProperty(
      "suggestNextMessage",
      expect.any(Boolean),
    );
  });
});

describe("the feature flags in a workspace's preferences", () => {
  it.each([
    ["a file from a build with fewer flags", { context_ring: true }],
    [
      "a flag this build does not know",
      { context_ring: true, retired_flag: true },
    ],
  ])("keeps what it can read from %s", (_, features) => {
    expect(WorkspacePreferencesSchema.parse({ features }).features).toEqual({
      context_ring: true,
      frame_profiler: false,
      guides: false,
      other_computers: false,
      chat_times: false,
    });
  });

  it("keeps a flag an earlier build still reads as it was stored, through every write", () => {
    const stored = { context_ring: true, scheduled_chats: true };
    const read = WorkspacePreferencesSchema.parse({ features: stored });
    expect(read.features).toEqual({
      context_ring: true,
      frame_profiler: false,
      guides: false,
      other_computers: false,
      chat_times: false,
      scheduled_chats: true,
    });

    getWorkspacePreferences().set("features", read.features);
    setWorkspaceFeature("guides", true);

    expect(getWorkspacePreferences().get("features")).toMatchObject({
      guides: true,
      scheduled_chats: true,
    });
    expect(getWorkspaceFeatures()).toEqual({
      context_ring: true,
      frame_profiler: false,
      guides: true,
      other_computers: false,
      chat_times: false,
    });
  });

  it("reads a flag that is not a switch as off", () => {
    expect(
      WorkspacePreferencesSchema.parse({ features: { context_ring: "yes" } })
        .features,
    ).toEqual({
      context_ring: false,
      frame_profiler: false,
      guides: false,
      other_computers: false,
      chat_times: false,
    });
  });

  it("starts with every flag off", () => {
    expect(WorkspacePreferencesSchema.parse({}).features).toEqual({
      context_ring: false,
      frame_profiler: false,
      guides: false,
      other_computers: false,
      chat_times: false,
    });
  });
});
