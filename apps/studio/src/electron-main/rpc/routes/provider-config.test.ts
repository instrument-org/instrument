import { call, os } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { startAuthCallbackServer } from "@/electron-main/auth/server";
import { KEYS_NOT_SAVABLE } from "@/electron-main/lib/key-file";

import { type InitialRPCContext } from "../context";
import { providerConfig } from "./provider-config";

const mocks = vi.hoisted(() => ({ canSaveKeys: true }));

vi.mock("@/electron-main/auth/server", () => ({
  startAuthCallbackServer: vi.fn(),
}));
vi.mock("@/electron-main/lib/openrouter-connect", () => ({
  cancelOpenRouterConnect: vi.fn(),
  connectOpenRouter: vi.fn(),
}));
vi.mock("@/electron-main/lib/capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));
vi.mock("@/electron-main/lib/key-file", () => ({
  canSaveKeys: () => mocks.canSaveKeys,
  KEYS_NOT_SAVABLE: "The keyring isn’t available.",
}));
vi.mock("@/electron-main/rpc/base", () => ({
  base: os.errors({ NOT_FOUND: {} }),
}));
vi.mock("@/electron-main/lib/get-ai-provider-configs", () => ({
  getAllAIProviderConfigs: () => [],
}));
vi.mock("@/electron-main/lib/workspace-host-client", () => ({
  hostClient: vi.fn(),
}));

// Nothing of the context is read on these paths.
const options = { context: {} as unknown as InitialRPCContext };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.canSaveKeys = true;
});

describe("providerConfig.connectOpenRouter", () => {
  it("refuses OpenRouter before the browser opens", async () => {
    mocks.canSaveKeys = false;

    await expect(
      call(providerConfig.connectOpenRouter, {}, options),
    ).resolves.toEqual({ error: KEYS_NOT_SAVABLE, outcome: "failed" });
    expect(startAuthCallbackServer).not.toHaveBeenCalled();
  });
});
