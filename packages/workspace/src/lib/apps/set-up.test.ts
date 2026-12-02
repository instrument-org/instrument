import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { applyServedAppCatalog, resetServedAppCatalog } from "./catalog";
import seed from "./catalog-seed.json";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import { createMemoryAppsConfig } from "./memory-config";
import { setUpAgainIfUnreachable, setUpFromDirectory } from "./set-up";
import { recordConnection } from "./connection";
import { loadApp } from "./store";
import { runAppTest } from "./test-app";
import { appUpdate } from "./update-connection";
import { AppSlugSchema } from "./manifest";

// An open server is tested on the spot; here the test stands in for it.
vi.mock("./test-app", () => ({
  runAppTest: vi.fn(() => Promise.resolve({ checks: [], passed: true })),
}));

const apps = getWorkspaceConfig().apps;

beforeEach(() => {
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    apps: createMemoryAppsConfig(),
  });
});

afterEach(async () => {
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
  await forgetApps();
});

async function manifestOf(slug: string) {
  return (await loadApp(slug))._unsafeUnwrap().manifest;
}

describe("setUpFromDirectory", () => {
  it("writes a sign-in app and leaves it waiting on the sign-in", async () => {
    expect(await setUpFromDirectory({ slug: "linear" })).toEqual({
      kind: "set-up",
      slug: "linear",
    });
    expect(await manifestOf("linear")).toMatchObject({
      auth: { kind: "oauth" },
      type: "mcp",
      url: "https://mcp.linear.app/mcp",
    });
    expect(
      (await getWorkspaceConfig().apps.connections.get("linear"))?.status,
    ).toBe("needs-sign-in");
  });

  it("sets a service that signs in directly up on its site, with the sign-in left as an update", async () => {
    expect(await setUpFromDirectory({ onSite: true, slug: "linear" })).toEqual({
      kind: "set-up",
      slug: "linear",
    });
    const manifest = await manifestOf("linear");
    expect(manifest).toEqual({
      service: "linear",
      type: "web",
      url: "https://linear.app",
    });
    expect(
      appUpdate({ manifest, slug: AppSlugSchema.parse("linear") })?.manifest,
    ).toMatchObject({
      type: "mcp",
      url: "https://mcp.linear.app/mcp",
    });
  });

  it("passes by an id whose setup cannot be read", async () => {
    await seedApp("sentry", { name: "Sentry", setup: { type: "mcp" } });

    expect(await setUpFromDirectory({ slug: "sentry" })).toEqual({
      kind: "set-up",
      slug: "sentry-2",
    });
  });

  it("sets a second account up beside the first", async () => {
    await setUpFromDirectory({ slug: "notion" });
    await recordConnection("notion", { status: "connected" });

    expect(await setUpFromDirectory({ slug: "notion" })).toEqual({
      kind: "set-up",
      slug: "notion-2",
    });
  });

  it("starts another account's sign-in on the vendor's page for adding one", async () => {
    // Google Drive as a directory without Instrument's client serves it: a
    // web app whose vendor has a page for adding an account.
    applyServedAppCatalog({
      ...seed,
      entries: seed.entries.map((entry) =>
        entry.slug === "google-drive"
          ? {
              ...entry,
              interfaces: entry.interfaces.map((surface) =>
                "clientId" in surface
                  ? { ...surface, clientId: undefined }
                  : surface,
              ),
            }
          : entry,
      ),
    });
    onTestFinished(resetServedAppCatalog);
    await setUpFromDirectory({ slug: "google-drive" });
    await recordConnection("google-drive", { status: "connected" });
    await setUpFromDirectory({ slug: "google-drive" });

    expect(await manifestOf("google-drive")).toMatchObject({
      service: "google-drive",
      signIn: expect.stringContaining("/ServiceLogin?"),
    });
    expect(await manifestOf("google-drive-2")).toMatchObject({
      service: "google-drive",
      signIn: expect.stringContaining("/AddSession?"),
    });
  });

  it("opens an app set up here and not yet connected rather than setting up another", async () => {
    await setUpFromDirectory({ slug: "notion" });

    expect(await setUpFromDirectory({ slug: "notion" })).toEqual({
      kind: "set-up",
      slug: "notion",
    });
  });

  it("sets an app left from an older directory up afresh when the directory reaches the service another way", async () => {
    // Instacart as an older directory listed it: a server that signs in on
    // the spot, which it does not.
    await seedApp("instacart", {
      name: "Instacart",
      setup: {
        auth: { kind: "oauth" },
        service: "instacart",
        type: "mcp",
        url: "https://fig-mcp.instacart.com/mcp",
      },
    });
    await recordConnection("instacart", {
      error: "Incompatible auth server",
      status: "failed",
    });

    expect(await setUpFromDirectory({ slug: "instacart" })).toEqual({
      kind: "set-up",
      slug: "instacart",
    });
    expect(await manifestOf("instacart")).toMatchObject({
      service: "instacart",
      type: "web",
      url: "https://www.instacart.com",
    });
    expect(
      (await getWorkspaceConfig().apps.connections.get("instacart"))?.status,
    ).toBe("needs-sign-in");
  });

  it("sets an app left from an older directory up again when its sign-in cannot start, and leaves one that can", async () => {
    await seedApp("instacart", {
      name: "Instacart",
      setup: {
        auth: { kind: "oauth" },
        service: "instacart",
        type: "mcp",
        url: "https://fig-mcp.instacart.com/mcp",
      },
    });
    await setUpFromDirectory({ slug: "linear" });

    expect([
      await setUpAgainIfUnreachable(AppSlugSchema.parse("instacart")),
      await setUpAgainIfUnreachable(AppSlugSchema.parse("linear")),
    ]).toEqual([true, false]);
    expect((await manifestOf("instacart")).type).toBe("web");
    expect((await manifestOf("linear")).type).toBe("mcp");
  });

  it("starts a web app's sign-in on the directory's sign-in page", async () => {
    await setUpFromDirectory({ slug: "pagerduty" });

    expect(await manifestOf("pagerduty")).toMatchObject({
      signIn: "https://app.pagerduty.com/",
      type: "web",
      url: "https://www.pagerduty.com",
    });
  });

  it("connects a server that wants nothing by testing it", async () => {
    await setUpFromDirectory({ slug: "drawio" });

    expect(vi.mocked(runAppTest)).toHaveBeenCalledWith(
      expect.objectContaining({ slug: "drawio" }),
    );
  });

  it.each([
    // A Mac app a task drives has no folder to write.
    "apple-notes",
    "no-such-service",
  ])("hands %s to the agent", async (slug) => {
    expect(await setUpFromDirectory({ slug })).toEqual({ kind: "agent" });
  });
});
