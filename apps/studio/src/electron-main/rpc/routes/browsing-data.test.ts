import { LinkClosedError } from "@instrument-org/workspace/workspace-host-link";
import { call, os } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type InitialRPCContext } from "../context";
import { browsingData } from "./browsing-data";

const mocks = vi.hoisted(() => ({
  markSignedOutOfSite: vi.fn((_input: { site: string | undefined }) =>
    Promise.resolve(),
  ),
}));

vi.mock("@/electron-main/rpc/base", () => ({ base: os.errors({}) }));
vi.mock("@/electron-main/lib/actions", () => ({ recordPersonAction: vi.fn() }));
// The browser's profile, which opens Electron's session.
vi.mock("@/electron-main/browser-view/browsing-data", () => ({
  browsingDataSummary: vi.fn(),
  clearBrowsingData: () => Promise.resolve(),
  deleteSiteData: () => Promise.resolve("tasky.example"),
  siteDataOf: vi.fn(),
}));
vi.mock("@/electron-main/browser-view/manager", () => ({
  getBrowserViewManager: () => ({ forgetSessionStorage: vi.fn() }),
}));
vi.mock(
  import("@/electron-main/lib/workspace-host-client"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    hostClient: () =>
      ({
        internal: { apps: { markSignedOutOfSite: mocks.markSignedOutOfSite } },
      }) as never,
  }),
);

const context = {} as InitialRPCContext;

beforeEach(() => {
  mocks.markSignedOutOfSite.mockClear();
});

describe("clearing the browser's data", () => {
  it("has the workspace mark its apps signed out in one call, of the site or of all", async () => {
    await call(
      browsingData.clear,
      { cache: false, siteData: true },
      { context },
    );
    await call(
      browsingData.deleteSite,
      { url: "https://app.tasky.example/today" },
      { context },
    );

    expect(mocks.markSignedOutOfSite.mock.calls).toEqual([
      [{ site: undefined }],
      [{ site: "tasky.example" }],
    ]);
  });

  it("has it marked in the next run of the workspace's process where one ended under it", async () => {
    mocks.markSignedOutOfSite.mockRejectedValueOnce(new LinkClosedError());

    await call(
      browsingData.deleteSite,
      { url: "https://app.tasky.example" },
      { context },
    );

    expect(mocks.markSignedOutOfSite).toHaveBeenCalledTimes(2);
  });
});
