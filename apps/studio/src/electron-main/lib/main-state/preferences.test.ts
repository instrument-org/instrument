import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import { flushStoreWrites } from "@/electron-main/stores/store";
import {
  getWorkspacePreferences,
  setWorkspaceFeature,
} from "@/electron-main/stores/workspace/preferences";

import { preferencesState } from "./preferences";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "main-state-preferences-"));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceMachineDir: () => dir,
}));
// The settings Settings lists, which reach every window: none here.
vi.mock("@/electron-main/lib/agent-settings", () => ({
  agentSettings: { list: vi.fn(), set: vi.fn() },
}));
// The computer's preferences in memory, announcing each change as the store
// in the app's data folder does; the workspace's are that store itself.
vi.mock("@/electron-main/stores/machine/preferences", async () => {
  const { publisher } = await import("@/electron-main/rpc/publisher");
  const kept = new Map<string, unknown>([
    ["offerFeedback", true],
    ["runProgramsWithoutSandbox", false],
  ]);
  const store = {
    get: (key: string) => kept.get(key),
    set: (key: string, value: unknown) => {
      kept.set(key, value);
      publisher.publish("preferences.updated", null);
    },
  };
  return { getMachinePreferences: () => store };
});
afterAll(() => {
  flushStoreWrites();
  fs.rmSync(dir, { force: true, recursive: true });
});

describe("main's state of the settings and flags, as the host reads it", () => {
  it("pushes each change to the preferences the host reads, and only those", () => {
    const pushed: unknown[] = [];
    const stop = preferencesState.changes((changed) => pushed.push(changed));
    const before = preferencesState.full().preferences;

    setWorkspaceFeature("other_computers", true);
    getWorkspacePreferences().set("keepHistory", false);
    getWorkspacePreferences().set("theme", "dark");
    getMachinePreferences().set("runProgramsWithoutSandbox", true);
    stop();
    setWorkspaceFeature("run_cards", true);

    expect(before).toMatchObject({
      features: { other_computers: false, run_cards: false },
      mayKeepHistory: true,
      programsWithoutSandbox: false,
    });
    const features = { ...before.features, other_computers: true };
    expect(pushed).toEqual([
      { preferences: { ...before, features } },
      { preferences: { ...before, features, mayKeepHistory: false } },
      {
        preferences: {
          ...before,
          features,
          mayKeepHistory: false,
          programsWithoutSandbox: true,
        },
      },
    ]);
  });
});
