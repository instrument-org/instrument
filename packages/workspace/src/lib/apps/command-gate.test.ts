import { afterEach, beforeEach, expect, it } from "vitest";

import { connectMacApp } from "../../test/helpers/mac-apps-launch";
import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { appCommandGate } from "./command-gate";
import { createMemoryAppsConfig } from "./memory-config";
import { loadApp } from "./store";

let apps = createMemoryAppsConfig();

beforeEach(() => {
  apps = createMemoryAppsConfig();
});

afterEach(forgetApps);

it("holds an app's command line until the app is connected", async () => {
  expect(await appCommandGate(apps, "obsidian")).toMatchObject({
    refusal: expect.stringContaining("instrument app catalog obsidian"),
  });

  await seedApp("obsidian", {
    name: "Obsidian",
    setup: { command: "obsidian", service: "obsidian", type: "cli" },
  });
  expect(await appCommandGate(apps, "obsidian")).toMatchObject({
    refusal: expect.stringContaining('Ask with connect_app for "obsidian"'),
  });

  const app = (await loadApp("obsidian"))._unsafeUnwrap();
  await apps.connections.change("obsidian", () => ({
    manifestHash: app.manifestHash,
    status: "connected",
    updatedAt: Date.now(),
  }));
  expect(await appCommandGate(apps, "obsidian")).toBeUndefined();
});

it("leaves every other program alone", async () => {
  expect(await appCommandGate(apps, "git")).toBeUndefined();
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
  await apps.connections.change("github", () => ({
    manifestHash: app.manifestHash,
    status: "connected",
    updatedAt: Date.now(),
  }));

  expect(await appCommandGate(apps, "gh")).toMatchObject({
    refusal: expect.stringContaining("`instrument app tools github`"),
  });
});

it("answers for a reachable Mac app by its server's name", async () => {
  expect(await appCommandGate(apps, "system-settings")).toBeUndefined();

  await connectMacApp(apps, "system-settings");
  expect(await appCommandGate(apps, "system-settings")).toHaveProperty(
    "connectedAs",
  );
});
