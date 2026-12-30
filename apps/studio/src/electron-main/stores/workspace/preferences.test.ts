import { describe, expect, it, vi } from "vitest";

import {
  getWorkspaceFeatures,
  getWorkspacePreferences,
  setWorkspaceFeature,
  WorkspacePreferencesSchema,
} from "./preferences";

// The store's file, held in memory.
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceMachineDir: () => "/machine",
}));
vi.mock("@/electron-main/stores/store", () => ({
  defineStore: () => {
    const stored = new Map<string, unknown>();
    return () => stored;
  },
}));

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
      outside_links: false,
      other_computers: false,
      chat_files: false,
      chat_times: false,
    });
  });

  it("keeps a flag an earlier build still reads as it was stored, through every write", () => {
    const stored = {
      context_ring: true,
      guides: true,
      scheduled_chats: true,
    };
    const read = WorkspacePreferencesSchema.parse({ features: stored });
    expect(read.features).toEqual({
      context_ring: true,
      frame_profiler: false,
      outside_links: false,
      guides: true,
      other_computers: false,
      chat_files: false,
      chat_times: false,
      scheduled_chats: true,
    });

    getWorkspacePreferences().set("features", read.features);
    setWorkspaceFeature("chat_times", true);

    expect(getWorkspacePreferences().get("features")).toMatchObject({
      guides: true,
      scheduled_chats: true,
    });
    expect(getWorkspaceFeatures()).toEqual({
      context_ring: true,
      frame_profiler: false,
      outside_links: false,
      other_computers: false,
      chat_files: false,
      chat_times: true,
    });
  });

  it("reads a flag that is not a switch as off", () => {
    expect(
      WorkspacePreferencesSchema.parse({ features: { context_ring: "yes" } })
        .features,
    ).toEqual({
      context_ring: false,
      frame_profiler: false,
      outside_links: false,
      other_computers: false,
      chat_files: false,
      chat_times: false,
    });
  });

  it("starts with every flag off", () => {
    expect(WorkspacePreferencesSchema.parse({}).features).toEqual({
      context_ring: false,
      frame_profiler: false,
      outside_links: false,
      other_computers: false,
      chat_files: false,
      chat_times: false,
    });
  });
});
