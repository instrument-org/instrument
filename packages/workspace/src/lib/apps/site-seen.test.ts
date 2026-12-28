import { type WorkspaceAppsConfig } from "../../types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { recordConnection, recordSiteSeen } from "./connection";
import { createMemoryAppsConfig } from "./memory-config";
import { setUpFromDirectory } from "./set-up";
import { loadApp } from "./store";

let apps: WorkspaceAppsConfig = createMemoryAppsConfig();

beforeEach(() => {
  apps = createMemoryAppsConfig();
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    apps,
  });
});

afterEach(async () => {
  apps = createMemoryAppsConfig();
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
  await forgetApps();
});

async function seen(slug: string, state: "signed-in" | "signed-out") {
  const app = (await loadApp(slug))._unsafeUnwrap();
  return recordSiteSeen(apps, slug, {
    by: "chat",
    manifest: app.manifest,
    manifestHash: app.manifestHash,
    state,
  });
}

describe("recordSiteSeen", () => {
  it("connects an app worked on its site when a chat sees it signed in", async () => {
    await setUpFromDirectory({ apps, way: "site", slug: "linear" });

    expect(await seen("linear", "signed-in")).toMatchObject({
      seenSignedIn: true,
      site: { by: "chat", state: "signed-in" },
      status: "connected",
    });
  });

  it("sets an app worked on its site back to waiting on a sign-in when a chat sees it signed out", async () => {
    await setUpFromDirectory({ apps, way: "site", slug: "linear" });
    await seen("linear", "signed-in");

    expect(await seen("linear", "signed-out")).toMatchObject({
      site: { by: "chat", state: "signed-out" },
      status: "needs-sign-in",
    });
  });

  it("leaves a direct connection as it is", async () => {
    await setUpFromDirectory({ apps, slug: "linear" });
    await recordConnection(apps, "linear", {
      status: "connected",
      toolCount: 12,
    });

    await seen("linear", "signed-out");

    expect(await apps.connections.get("linear")).toMatchObject({
      site: { by: "chat", state: "signed-out" },
      status: "connected",
      toolCount: 12,
    });
  });

  it("keeps what was seen of the site through a later sign-in to the direct connection", async () => {
    await setUpFromDirectory({ apps, slug: "linear" });
    await seen("linear", "signed-in");

    await recordConnection(apps, "linear", { status: "connected" });

    expect((await apps.connections.get("linear"))?.site?.state).toBe(
      "signed-in",
    );
  });

  it("keeps what is seen under a further connection's name on its app, which has the site", async () => {
    await setUpFromDirectory({ apps, way: "site", slug: "linear" });
    await seedApp("linear.tools", {
      name: "Linear",
      setup: {
        auth: { kind: "oauth" },
        type: "mcp",
        url: "https://mcp.linear.app/mcp",
      },
    });

    await seen("linear.tools", "signed-in");

    expect(await apps.connections.get("linear")).toMatchObject({
      site: { by: "chat", state: "signed-in" },
      status: "connected",
    });
    expect(await apps.connections.get("linear.tools")).toBeUndefined();
  });
});
