import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { publisher } from "../../rpc/publisher";
import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { actionLog } from "../actions/log";
import { getWorkspaceConfig } from "../workspace-config";
import { appChanged, appEventOf } from "./changed";
import { loadApp } from "./store";

const { apps } = getWorkspaceConfig();

beforeEach(async () => {
  await seedApp("drafts", {
    name: "Drafts",
    setup: {
      auth: { kind: "none" },
      package: "@agiletortoise/drafts-mcp-server",
      runtime: "node",
      type: "mcp-local",
    },
  });
});

afterEach(async () => {
  await forgetApps();
});

/** What `act` publishes about apps, in order. */
async function heard(act: () => Promise<void>) {
  const said: unknown[] = [];
  const stops = [
    publisher.subscribe("app.updated", () => said.push("app.updated")),
    publisher.subscribe("app.event", (event) => said.push(event)),
  ];
  await act();
  for (const stop of stops) {
    stop();
  }
  return said;
}

describe("appChanged", () => {
  it("tells the lists, and the chat what the user did under the app's own name", async () => {
    expect(
      await heard(() =>
        appChanged(apps, "drafts", { detail: "12 tools", event: "connected" }),
      ),
    ).toEqual([
      "app.updated",
      {
        detail: "12 tools",
        event: "connected",
        name: "Drafts",
        noAccount: true,
        slug: "drafts",
      },
    ]);
  });

  it.each([
    ["oauth", "external"],
    // A key the app uses has no sign-in, whatever its record kept of an earlier one.
    ["none", undefined],
  ] as const)(
    "tells where an app with %s sign-in signed in: %s",
    async (kind, from) => {
      await seedApp("tella", {
        name: "Tella",
        setup: {
          auth: { kind },
          type: "mcp",
          url: "https://api.tella.com/mcp",
        },
      });
      await apps.connections.change("tella", () => ({
        signedInFrom: "external",
        status: "connected",
        updatedAt: 0,
      }));
      const event = await appEventOf(apps, "tella", { event: "connected" });
      expect(event.signedInFrom).toBe(from);
    },
  );

  it("keeps a sign-in going through or failing in the action log, by the app's name", async () => {
    actionLog().clear();
    await appChanged(apps, "drafts", { event: "connected" });
    await appChanged(apps, "drafts", { detail: "no key", event: "failed" });
    await appChanged(apps, "drafts", { event: "declined" });
    await appChanged(apps, "drafts", { event: "disconnected" });
    const logged = await actionLog().read({ since: 0 });
    actionLog().clear();
    expect(logged.map(({ at: _at, ...action }) => action)).toEqual([
      { did: "signed in", kind: "app", name: "Drafts" },
      { did: "sign-in failed", kind: "app", name: "Drafts" },
    ]);
  });

  it("tells a key let to go further as that alone, and logs no sign-in for it", async () => {
    const hosts = ["https://uploads.example.com"];
    actionLog().clear();
    expect(
      await heard(() =>
        appChanged(apps, "drafts", { event: "connected", hosts }),
      ),
    ).toEqual([
      "app.updated",
      { event: "connected", hosts, name: "Drafts", slug: "drafts" },
    ]);
    expect(await actionLog().read({ since: 0 })).toEqual([]);
  });

  it("tells only the lists when nobody did anything the chat should hear", async () => {
    expect(await heard(() => appChanged(apps, "drafts"))).toEqual([
      "app.updated",
    ]);
  });

  it("tells the chat the site a web app is worked on", async () => {
    await seedApp("drive", {
      name: "Google Drive",
      setup: { type: "web", url: "https://drive.google.com" },
    });
    expect(
      await heard(() => appChanged(apps, "drive", { event: "connected" })),
    ).toEqual([
      "app.updated",
      {
        event: "connected",
        name: "Google Drive",
        slug: "drive",
        web: "https://drive.google.com",
      },
    ]);
  });

  it("names the other connected apps of the service with no account named", async () => {
    const notion = (account?: string) => ({
      name: "Notion",
      setup: {
        ...(account === undefined ? {} : { account }),
        auth: { kind: "oauth" },
        type: "mcp",
        url: "https://mcp.notion.com/mcp",
      },
    });
    await seedApp("notion", notion());
    await seedApp("notion-2", notion());
    await seedApp("notion-3", notion("Garden Club"));
    // Set up and never connected, so there is no service to ask.
    await seedApp("notion-4", notion());
    for (const slug of ["notion", "notion-2", "notion-3"]) {
      const loaded = (await loadApp(slug))._unsafeUnwrap();
      await apps.connections.change(slug, () => ({
        account: loaded.manifest.account,
        manifestHash: loaded.manifestHash,
        status: "connected",
        updatedAt: 0,
      }));
    }
    const event = await appEventOf(apps, "notion-2", { event: "connected" });
    expect(event.unnamedSiblings).toEqual(["notion"]);

    // A further connection of one is that app, whose own is no sibling.
    await seedApp("notion.api", {
      name: "Notion",
      setup: {
        auth: { kind: "bearer" },
        service: "notion",
        test: { path: "/v1/users/me" },
        type: "api",
        url: "https://api.notion.com",
      },
    });
    const further = await appEventOf(apps, "notion.api", {
      event: "connected",
    });
    expect(further.unnamedSiblings).toEqual(["notion-2"]);
  });

  it("names an app that is gone by its slug", async () => {
    expect(
      await heard(() => appChanged(apps, "gone", { event: "removed" })),
    ).toEqual([
      "app.updated",
      { event: "removed", name: "gone", slug: "gone" },
    ]);
  });

  it("gives a sign-in of the app's own that failed the site to sign in on instead", async () => {
    await seedApp("linear", {
      name: "Linear",
      setup: {
        auth: { kind: "oauth" },
        type: "mcp",
        url: "https://mcp.linear.app/mcp",
      },
    });
    expect(
      await heard(async () => {
        await appChanged(apps, "linear", {
          detail: "access_denied: AADSTS65001",
          ended: "refused",
          event: "failed",
        });
        // A local server's failure has no site to go to.
        await appChanged(apps, "drafts", { detail: "exit 1", event: "failed" });
      }),
    ).toMatchInlineSnapshot(`
      [
        "app.updated",
        {
          "detail": "access_denied: AADSTS65001",
          "event": "failed",
          "name": "Linear",
          "signIn": {
            "ended": "refused",
            "web": "https://linear.app",
          },
          "slug": "linear",
        },
        "app.updated",
        {
          "detail": "exit 1",
          "event": "failed",
          "name": "Drafts",
          "slug": "drafts",
        },
      ]
    `);
  });
});
