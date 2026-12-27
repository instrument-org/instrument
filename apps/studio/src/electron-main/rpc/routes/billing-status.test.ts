import {
  endDefaultModelStandIn,
  setDefaultModel,
} from "@/electron-main/lib/set-default-model";
import { call, os } from "@orpc/server";
import { beforeEach, expect, it, vi } from "vitest";

import { type InitialRPCContext } from "../context";
import { billing } from "./billing";

const mocks = vi.hoisted(() => ({
  account: "active",
}));

vi.mock("electron", () => ({ app: { isPackaged: true } }));
vi.mock("@/electron-main/auth/server", () => ({}));
vi.mock("@/electron-main/auth/website-wait", () => ({}));
vi.mock("@/electron-main/lib/billing-website", () => ({}));
vi.mock("@/electron-main/lib/hosted-features", () => ({
  lastHostedRefusalAt: () => 0,
  recordHostedFeatures: vi.fn(),
  setHostedFeaturesReader: vi.fn(),
}));
vi.mock("@/electron-main/lib/hosted-limiter", () => ({
  recordHostedLimits: vi.fn(),
}));
vi.mock("@/electron-main/lib/notices", () => ({ fetchNotices: vi.fn() }));
vi.mock("@/electron-main/lib/platform-refusals", () => ({}));
vi.mock("@/electron-main/lib/set-default-model", () => ({
  endDefaultModelStandIn: vi.fn(),
  setDefaultModel: vi.fn(),
}));
vi.mock("@/electron-main/platform-api/base-url", () => ({}));
vi.mock("@/electron-main/platform-api/client", () => ({
  platformApiRpcClient: {
    billing: {
      status: {
        call: () => Promise.resolve({ account: { state: mocks.account } }),
      },
    },
  },
}));
vi.mock("@/electron-main/platform-api/utils", () => ({
  getToken: () => "mine",
}));
vi.mock("@/electron-main/rpc/base", () => ({
  authenticated: os,
  base: os,
  devOnly: os,
}));
vi.mock("@/electron-main/stores/workspace/session", () => ({}));

beforeEach(() => {
  vi.mocked(setDefaultModel).mockClear();
});

it.each([
  { account: "active", fills: [{ replacing: "unset" }] },
  { account: "plan-required", fills: [] },
])(
  "asks for a default where none is stored, for a status of $account: $fills",
  async ({ account, fills }) => {
    mocks.account = account;
    // `as`: nothing of the context is read here.
    const context = {} as InitialRPCContext;
    await call(billing.status, undefined, { context });
    expect(vi.mocked(setDefaultModel).mock.calls.flat()).toEqual(fills);
    expect(endDefaultModelStandIn).toHaveBeenLastCalledWith({ state: account });
  },
);
