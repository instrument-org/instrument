import { type WorkspaceAppsConfig } from "../../types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { recordConnection } from "./connection";
import { createMemoryAppsConfig } from "./memory-config";
import { signedInOnSite } from "./settle-connection";
import { loadApp } from "./store";

let apps: WorkspaceAppsConfig;
const X_COOKIES = [{ cookies: 7, site: "x.com" }];

beforeEach(() => {
  apps = createMemoryAppsConfig();
});

afterEach(async () => {
  await forgetApps();
});

async function seeded(slug: string, setup: Record<string, unknown>) {
  await seedApp(slug, { name: slug, setup });
  return (await loadApp(slug))._unsafeUnwrap();
}

describe("signedInOnSite", () => {
  it("connects a web app on its manifest, as whoever signed in this time, with the sites the sign-in left cookies on", async () => {
    const app = await seeded("grok", { type: "web", url: "https://grok.com" });
    await recordConnection(apps, "grok", {
      account: "sam@example.com",
      seenSignedIn: true,
      status: "needs-sign-in",
    });

    await signedInOnSite(apps, app, { cookieSites: X_COOKIES });

    const connection = await apps.connections.get("grok");
    expect(connection).toMatchObject({
      manifestHash: app.manifestHash,
      signInCookieSites: X_COOKIES,
      site: { by: "person", state: "signed-in" },
      status: "connected",
    });
    expect(connection?.account).toBeUndefined();
  });

  it("records only the site of an app that connects directly, signed in by the person", async () => {
    const app = await seeded("chat", {
      auth: { kind: "oauth" },
      type: "mcp",
      url: "https://mcp.chat.example.com/mcp",
    });
    await recordConnection(apps, "chat", { status: "needs-sign-in" });

    await signedInOnSite(apps, app, { cookieSites: [] });

    expect(await apps.connections.get("chat")).toMatchObject({
      site: { by: "person", state: "signed-in" },
      status: "needs-sign-in",
    });
  });

  it.each([
    ["recipe-box", {}],
    // One the directory lists, at the person's own address and not the
    // service's.
    ["gitlab", { service: "gitlab", webChosen: true }],
  ])(
    "puts %s, which waits on a key, on its site signed in",
    async (slug, service) => {
      const app = await seeded(slug, {
        auth: { kind: "bearer" },
        test: { path: "/me" },
        type: "api",
        url: "https://code.example.com:8443/api/v1",
      });
      await recordConnection(apps, slug, { status: "needs-key" });

      await signedInOnSite(apps, app, { cookieSites: [] });

      const moved = (await loadApp(slug))._unsafeUnwrap();
      expect(moved.manifest).toEqual({
        ...service,
        type: "web",
        url: "https://code.example.com:8443",
      });
      expect(await apps.connections.get(slug)).toMatchObject({
        insteadOfKey: true,
        manifestHash: moved.manifestHash,
        status: "connected",
      });
    },
  );

  it("puts a listed service with no other way in on the site the directory gives", async () => {
    const app = await seeded("wrike", {
      auth: { kind: "bearer" },
      service: "wrike",
      type: "mcp",
      url: "https://mcp.wrike.com/v2",
    });
    await recordConnection(apps, "wrike", { status: "needs-key" });

    await signedInOnSite(apps, app, { cookieSites: [] });

    expect((await loadApp("wrike"))._unsafeUnwrap().manifest).toEqual({
      service: "wrike",
      signIn: "https://login.wrike.com/login/",
      type: "web",
      url: "https://www.wrike.com/workspace.htm",
    });
    expect(await apps.connections.get("wrike")).toMatchObject({
      insteadOfKey: true,
      status: "connected",
    });
  });

  it("leaves such an app on its key once it has connected with one", async () => {
    const setup = {
      auth: { kind: "bearer" },
      test: { path: "/me" },
      type: "api",
      url: "https://recipes.example.com/api",
    };
    const app = await seeded("recipe-box", setup);
    await recordConnection(apps, "recipe-box", {
      manifestHash: app.manifestHash,
      status: "connected",
    });

    await signedInOnSite(apps, app, { cookieSites: [] });

    expect((await loadApp("recipe-box"))._unsafeUnwrap().manifest).toEqual(
      setup,
    );
  });
});
