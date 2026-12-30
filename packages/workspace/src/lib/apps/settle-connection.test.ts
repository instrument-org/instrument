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

  it("says a sign-in read from the page was, until the next one the person says", async () => {
    const app = await seeded("grok", { type: "web", url: "https://grok.com" });

    await signedInOnSite(apps, app, { cookieSites: [], looksSignedIn: true });
    expect(await apps.connections.get("grok")).toMatchObject({
      looksSignedIn: true,
      site: { by: "chat", state: "signed-in" },
      status: "connected",
    });

    await signedInOnSite(apps, app, { cookieSites: [] });
    const said = await apps.connections.get("grok");
    expect(said?.looksSignedIn).toBeUndefined();
    expect(said?.site?.by).toBe("person");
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
});
