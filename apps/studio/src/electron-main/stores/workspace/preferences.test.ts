import { describe, expect, it } from "vitest";

import { WorkspacePreferencesSchema } from "./preferences";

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
      guides: false,
      other_computers: false,
      workspace_process: false,
      scheduled_chats: false,
    });
  });

  it("reads a flag that is not a switch as off", () => {
    expect(
      WorkspacePreferencesSchema.parse({ features: { context_ring: "yes" } })
        .features,
    ).toEqual({
      context_ring: false,
      guides: false,
      other_computers: false,
      scheduled_chats: false,
      workspace_process: false,
    });
  });

  it("starts with every flag off", () => {
    expect(WorkspacePreferencesSchema.parse({}).features).toEqual({
      context_ring: false,
      guides: false,
      other_computers: false,
      workspace_process: false,
      scheduled_chats: false,
    });
  });
});
