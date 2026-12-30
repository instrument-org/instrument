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
// The rule for asking how the app is doing, which reads the notices and sends reports.
vi.mock("@/electron-main/lib/feedback-question", () => ({
  mayAskForFeedback: () => true,
}));
const system = vi.hoisted(() => ({
  country: "DE",
  languages: "de-DE,de;q=0.9",
}));
vi.mock("@/electron-main/lib/system-country", () => ({
  systemCountry: () => system.country,
}));
vi.mock("@/electron-main/lib/user-agent", () => ({
  preferredAcceptLanguage: () => system.languages,
}));
const mayChange = vi.hoisted(() => new Set<() => void>());
vi.mock("./system-settings", () => ({
  whenSystemSettingsMayChange: (read: () => void) => {
    mayChange.add(read);
    return () => mayChange.delete(read);
  },
}));
// The computer's preferences in a folder here, in place of the app's data
// folder.
vi.mock("electron-store", async (importOriginal) => {
  const { default: ElectronStore } =
    await importOriginal<typeof import("electron-store")>();
  return {
    default: class extends ElectronStore {
      constructor(options: { cwd?: string }) {
        super({ cwd: path.join(dir, "app-data"), ...options });
      }
    },
  };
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
    setWorkspaceFeature("guides", true);

    expect(before).toMatchObject({
      features: { guides: false, other_computers: false },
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

  it("tells the computer's country, as it is now, only while the person shares it with chats", () => {
    const pushed: unknown[] = [];
    const stop = preferencesState.changes(({ preferences }) => {
      pushed.push([preferences?.systemCountry, preferences?.acceptLanguage]);
    });

    system.country = "FR";
    system.languages = "fr-FR";
    for (const read of mayChange) {
      read();
    }
    getWorkspacePreferences().set("shareRegionWithChats", false);
    stop();

    expect(pushed).toEqual([
      ["FR", "fr-FR"],
      [undefined, "fr-FR"],
    ]);
  });

  it("tells the switches of a file it can't read as not read, until each is set", async () => {
    flushStoreWrites();
    const appData = path.join(dir, "app-data");
    for (const file of [
      path.join(dir, "preferences.json"),
      ...fs.readdirSync(appData).map((name) => path.join(appData, name)),
    ]) {
      fs.writeFileSync(file, '{"keepHistory": fal');
    }
    vi.resetModules();
    const { preferencesState: relaunched } = await import("./preferences");
    const stores = await import("@/electron-main/stores/workspace/preferences");
    const now = () => relaunched.full().preferences;
    expect(now()).toMatchObject({
      mayKeepHistory: "not read",
      mayOfferFeedback: "not read",
      mayShareActions: "not read",
      programsWithoutSandbox: "not read",
    });
    expect(now().systemCountry).toBeUndefined();

    expect([stores.keepsHistory(), stores.isHistoryOff()]).toEqual([
      false,
      false,
    ]);

    // A change of another setting writes the defaults over the file.
    stores.getWorkspacePreferences().set("theme", "dark");
    stores.getWorkspacePreferences().set("keepHistory", false);

    expect(now()).toMatchObject({
      mayKeepHistory: false,
      mayShareActions: "not read",
    });
    expect(stores.isHistoryOff()).toBe(true);
  });

  it("tells a switch whose value it doesn't know as not read, and the others as they are", async () => {
    flushStoreWrites();
    fs.writeFileSync(
      path.join(dir, "preferences.json"),
      '{"keepHistory":"weekly","shareActionsWithChats":true}',
    );
    vi.resetModules();
    const { preferencesState: relaunched } = await import("./preferences");
    expect(relaunched.full().preferences).toMatchObject({
      mayKeepHistory: "not read",
      mayShareActions: true,
    });
  });
});
