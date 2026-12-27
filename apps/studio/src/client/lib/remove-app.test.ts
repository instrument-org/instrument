import { beforeEach, expect, it, vi } from "vitest";

import { removeApp } from "./remove-app";

const mocks = vi.hoisted(() => ({
  remove: vi.fn<() => Promise<{ service?: string }>>(),
  serviceRemoved: vi.fn(() => Promise.resolve()),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    apps: { connectBannerServiceRemoved: { call: mocks.serviceRemoved } },
    workspace: { apps: { remove: { call: mocks.remove } } },
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

it("lets the banner offer a service again once its app is out", async () => {
  mocks.remove.mockResolvedValue({ service: "notion" });
  await removeApp({ slug: "notion" });
  expect(mocks.serviceRemoved).toHaveBeenCalledWith({ service: "notion" });
});

it("tells the banner nothing of a further connection", async () => {
  mocks.remove.mockResolvedValue({});
  await removeApp({ slug: "notion.api" });
  expect(mocks.serviceRemoved).not.toHaveBeenCalled();
});
