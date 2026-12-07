import { afterEach, beforeEach, expect, it } from "vitest";

import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { appCommandRefusal } from "./command-gate";
import { createMemoryAppsConfig } from "./memory-config";
import { loadApp } from "./store";

const previous = getWorkspaceConfig();

beforeEach(() => {
  setWorkspaceConfig({ ...previous, apps: createMemoryAppsConfig() });
});

afterEach(async () => {
  setWorkspaceConfig(previous);
  await forgetApps();
});

it("holds an app's command line until the app is connected", async () => {
  expect(await appCommandRefusal("obsidian")).toContain(
    "instrument app catalog obsidian",
  );

  await seedApp("obsidian", {
    name: "Obsidian",
    setup: { command: "obsidian", service: "obsidian", type: "cli" },
  });
  expect(await appCommandRefusal("obsidian")).toContain(
    'Ask with connect_app for "obsidian"',
  );

  const app = (await loadApp("obsidian"))._unsafeUnwrap();
  await getWorkspaceConfig().apps.connections.set("obsidian", {
    manifestHash: app.manifestHash,
    status: "connected",
    updatedAt: Date.now(),
  });
  expect(await appCommandRefusal("obsidian")).toBeUndefined();
});

it("leaves every other program alone", async () => {
  expect(await appCommandRefusal("git")).toBeUndefined();
});
