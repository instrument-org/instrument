import { type WorkspaceAppsConfig } from "../../types";
import { afterEach, describe, expect, it } from "vitest";

import { StoreId } from "../../schemas/store-id";
import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { type AppConnection } from "./connection";
import { AppSlugSchema } from "./manifest";
import { createMemoryAppsConfig } from "./memory-config";
import { signedOutAppAt, signedOutAppNoteFor } from "./signed-out-app-site";
import { type AppInfo, loadApp } from "./store";

let apps: WorkspaceAppsConfig = createMemoryAppsConfig();

const slack: AppInfo = {
  manifest: {
    auth: { kind: "oauth" },
    type: "mcp",
    url: "https://mcp.slack.com/mcp",
  },
  manifestHash: "h",
  name: "Slack",
  slug: AppSlugSchema.parse("slack"),
};

const slackOnWeb: AppInfo = {
  manifest: { type: "web", url: "https://app.slack.com" },
  manifestHash: "h",
  name: "Slack",
  slug: AppSlugSchema.parse("slack-web"),
};

function standing(
  status: AppConnection["status"],
): Record<string, AppConnection> {
  return {
    slack: { manifestHash: "h", status, updatedAt: 0 },
    "slack-web": { manifestHash: "h", status, updatedAt: 0 },
  };
}

describe("signedOutAppAt", () => {
  it("finds an app needing a sign-in on any host of its site", () => {
    expect(
      signedOutAppAt(
        "acme.slack.com",
        [slackOnWeb, slack],
        standing("needs-sign-in"),
      )?.slug,
    ).toBe("slack");
  });

  it("finds none for a connected app", () => {
    expect(
      signedOutAppAt("acme.slack.com", [slack], standing("connected")),
    ).toBeUndefined();
  });

  it("finds none for a web app, whose sign-in is the page's", () => {
    expect(
      signedOutAppAt("acme.slack.com", [slackOnWeb], standing("needs-sign-in")),
    ).toBeUndefined();
  });

  it("finds none on another site", () => {
    expect(
      signedOutAppAt("example.com", [slack], standing("needs-sign-in")),
    ).toBeUndefined();
  });
});

describe("signedOutAppNoteFor", () => {
  const previous = getWorkspaceConfig();

  afterEach(async () => {
    setWorkspaceConfig(previous);
    await forgetApps();
  });

  it("names the connection of an app that needs the sign-in, once a session, and records the site on the app", async () => {
    apps = createMemoryAppsConfig();
    setWorkspaceConfig({ ...previous, apps });
    const { connections } = apps;
    await seedApp("slack", {
      name: "Slack",
      setup: { ...slackOnWeb.manifest, service: "slack" },
    });
    await seedApp("slack.tools", {
      name: "Slack",
      setup: { ...slack.manifest, service: "slack" },
    });
    for (const [slug, status] of [
      ["slack", "connected"],
      ["slack.tools", "needs-sign-in"],
    ] as const) {
      const manifestHash = (await loadApp(slug))._unsafeUnwrap().manifestHash;
      await connections.change(slug, () => ({
        manifestHash,
        status,
        updatedAt: 0,
      }));
    }
    const sessionId = StoreId.newSessionId();
    const note = () =>
      signedOutAppNoteFor({
        apps,
        address: "https://app.slack.com/client/T0/C0",
        role: "chat",
        sessionId,
      });

    expect(await note()).toMatchInlineSnapshot(`
      "app.slack.com is Slack's site. "slack.tools" needs the user to sign in, and signing in on this page does not connect it. Record what this page shows with \`instrument app site slack signed-in\` or \`signed-out\`. Signed in, work here, and ask with connect_app only for what the site can't do; signed out, ask with connect_app.
      "
    `);
    expect(await note()).toBeUndefined();
  });
});
