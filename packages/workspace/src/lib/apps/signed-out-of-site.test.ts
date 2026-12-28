import { type WorkspaceAppsConfig } from "../../types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { recordConnection } from "./connection";
import { createMemoryAppsConfig } from "./memory-config";
import { markSignedOutOfSite } from "./signed-out-of-site";

let apps: WorkspaceAppsConfig = createMemoryAppsConfig();
const SIGNED_IN = {
  site: { at: 1, by: "chat", state: "signed-in" },
  status: "connected",
} as const;

beforeEach(async () => {
  apps = createMemoryAppsConfig();
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    apps,
  });
  await seedApp("drawing", {
    name: "Drawing",
    setup: {
      auth: { kind: "oauth" },
      type: "mcp",
      url: "https://mcp.drawing.example/mcp",
    },
  });
  await seedApp("tasky", {
    name: "Tasky",
    setup: { type: "web", url: "https://app.tasky.example" },
  });
  await seedApp("notes", {
    name: "Notes",
    setup: { type: "web", url: "https://nottasky.example" },
  });
  // Set while its own sign-in ran, so they say nothing of its site.
  await recordConnection(apps, "drawing", {
    ...SIGNED_IN,
    signInCookieSites: [{ cookies: 1, site: "tasky.example" }],
  });
  await recordConnection(apps, "tasky", {
    ...SIGNED_IN,
    signInCookieSites: [{ cookies: 2, site: "idp.example" }],
  });
  await recordConnection(apps, "notes", { ...SIGNED_IN });
});

afterEach(async () => {
  apps = createMemoryAppsConfig();
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
  await forgetApps();
});

/** How each app's connection stands, and its site as last seen. */
async function standings() {
  const connections = await apps.connections.list();
  return Object.fromEntries(
    Object.entries(connections).map(([slug, { site, status }]) => [
      slug,
      `${status}, ${site?.state ?? "never seen"}`,
    ]),
  );
}

const STANDING = {
  drawing: "connected, signed-in",
  notes: "connected, signed-in",
  tasky: "connected, signed-in",
};

describe("markSignedOutOfSite", () => {
  it("signs every app out on its site, leaving a direct connection standing", async () => {
    await markSignedOutOfSite(apps, undefined);

    expect(await standings()).toEqual({
      drawing: "connected, signed-out",
      notes: "needs-sign-in, signed-out",
      tasky: "needs-sign-in, signed-out",
    });
  });

  it.each([
    ["tasky.example", { tasky: "needs-sign-in, signed-out" }],
    ["idp.example", { tasky: "needs-sign-in, signed-out" }],
    ["drawing.example", { drawing: "connected, signed-out" }],
    ["elsewhere.example", {}],
  ])("signs out on %s alone the app it signs in", async (site, left) => {
    await markSignedOutOfSite(apps, site);

    expect(await standings()).toEqual({ ...STANDING, ...left });
  });
});
