import { afterEach, beforeEach, expect, it } from "vitest";

import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { appCommandGate } from "./command-gate";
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
  expect(await appCommandGate("obsidian")).toMatchObject({
    refusal: expect.stringContaining("instrument app catalog obsidian"),
  });

  await seedApp("obsidian", {
    name: "Obsidian",
    setup: { command: "obsidian", service: "obsidian", type: "cli" },
  });
  expect(await appCommandGate("obsidian")).toMatchObject({
    refusal: expect.stringContaining('Ask with connect_app for "obsidian"'),
  });

  const app = (await loadApp("obsidian"))._unsafeUnwrap();
  await getWorkspaceConfig().apps.connections.change("obsidian", () => ({
    manifestHash: app.manifestHash,
    status: "connected",
    updatedAt: Date.now(),
  }));
  expect(await appCommandGate("obsidian")).toBeUndefined();
});

it("leaves every other program alone", async () => {
  expect(await appCommandGate("git")).toBeUndefined();
});

it("offers a service's own connection before its command line's", async () => {
  await seedApp("github", {
    name: "GitHub",
    setup: {
      auth: { kind: "oauth" },
      type: "mcp",
      url: "https://api.githubcopilot.com/mcp/",
    },
  });
  const app = (await loadApp("github"))._unsafeUnwrap();
  await getWorkspaceConfig().apps.connections.change("github", () => ({
    manifestHash: app.manifestHash,
    status: "connected",
    updatedAt: Date.now(),
  }));

  expect(await appCommandGate("gh")).toMatchObject({
    refusal: expect.stringContaining("`instrument app tools github`"),
  });
});
