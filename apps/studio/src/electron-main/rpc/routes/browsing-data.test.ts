import { call, os } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type InitialRPCContext } from "../context";
import { browsingData } from "./browsing-data";

const mocks = vi.hoisted(() => ({
  /** Each app's connection record, by slug. */
  connections: new Map<string, Record<string, unknown>>(),
  deleted: "tasky.example",
}));

vi.mock("@/electron-main/rpc/base", () => ({ base: os.errors({}) }));
vi.mock("@/electron-main/lib/actions", () => ({ recordPersonAction: vi.fn() }));
// The browser's profile, which opens Electron's session.
vi.mock("@/electron-main/browser-view/browsing-data", () => ({
  browsingDataSummary: vi.fn(),
  clearBrowsingData: () => Promise.resolve(),
  deleteSiteData: () => Promise.resolve(mocks.deleted),
  siteDataOf: vi.fn(),
}));
vi.mock("@/electron-main/browser-view/manager", () => ({
  getBrowserViewManager: () => ({ forgetSessionStorage: vi.fn() }),
}));
vi.mock("@/electron-main/lib/workspace-host-client", () => {
  const setups = {
    drawing: {
      auth: { kind: "oauth" },
      type: "mcp",
      url: "https://mcp.drawing.example/mcp",
    },
    tasky: { type: "web", url: "https://app.tasky.example" },
  };
  const record = (slug: string, change: object) => {
    mocks.connections.set(slug, { ...mocks.connections.get(slug), ...change });
    return Promise.resolve();
  };
  // A workspace of two apps, where this test has none.
  const internal = {
    appConnections: {
      recordConnection: ({ patch, slug }: { patch: object; slug: string }) =>
        record(slug, patch),
    },
    apps: {
      recordSiteSeen: ({
        seen: { by, state },
        slug,
      }: {
        seen: { by: string; state: string };
        slug: string;
      }) => record(slug, { site: { by, state } }),
    },
    appStore: {
      listApps: () =>
        Promise.resolve({
          apps: Object.entries(setups).map(([slug, manifest]) => ({
            manifest,
            manifestHash: "h",
            name: slug,
            slug,
          })),
          invalid: [],
        }),
      readConnection: ({ slug }: { slug: string }) =>
        Promise.resolve(mocks.connections.get(slug)),
    },
  };
  return { hostClient: () => ({ internal }) };
});

const context = {} as InitialRPCContext;
const SIGNED_IN = { site: { by: "chat", state: "signed-in" } };

/** How each connection stands: its status, and its site as last seen. */
const standings = () =>
  Object.fromEntries(
    [...mocks.connections].map(([slug, { site, status }]) => [
      slug,
      { site: (site as undefined | { state: string })?.state, status },
    ]),
  );

beforeEach(() => {
  mocks.connections = new Map([
    [
      "drawing",
      {
        ...SIGNED_IN,
        // Set while its own sign-in ran, so they say nothing of its site.
        signInCookieSites: [{ cookies: 1, site: "tasky.example" }],
        status: "connected",
      },
    ],
    ["tasky", { status: "connected", ...SIGNED_IN }],
  ]);
});

describe("clearing the browser's data", () => {
  it("signs every app out on its site, leaving a direct connection standing", async () => {
    await call(
      browsingData.clear,
      { cache: false, siteData: true },
      { context },
    );

    expect(standings()).toEqual({
      drawing: { site: "signed-out", status: "connected" },
      tasky: { site: "signed-out", status: "needs-sign-in" },
    });
  });

  it.each([
    ["tasky.example", { drawing: "signed-in", tasky: "signed-out" }],
    ["drawing.example", { drawing: "signed-out", tasky: "signed-in" }],
  ])(
    "signs out on %s alone the app it is the site of",
    async (deleted, left) => {
      mocks.deleted = deleted;

      await call(
        browsingData.deleteSite,
        { url: `https://${deleted}` },
        { context },
      );

      const { drawing, tasky } = standings();
      expect({ drawing: drawing?.site, tasky: tasky?.site }).toEqual(left);
    },
  );
});
