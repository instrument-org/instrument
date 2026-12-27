import { AIGatewayModelURI } from "@instrument-org/ai-gateway/schemas";
import { call, os } from "@orpc/server";
import fs from "node:fs";
import nodeOs from "node:os";
import path from "node:path";
import { afterAll, expect, it, vi } from "vitest";

import { getWorkspacePreferences } from "@/electron-main/stores/workspace/preferences";

import { type InitialRPCContext } from "../context";
import { preferences } from "./preferences";

const dir = fs.mkdtempSync(path.join(nodeOs.tmpdir(), "preferences-route-"));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceMachineDir: () => dir,
}));
vi.mock("@/electron-main/rpc/base", () => ({ base: os, devOnly: os }));
// The computer's stores in a folder here, in place of the app's data folder.
vi.mock("electron-store", async (importOriginal) => {
  const { default: ElectronStore } =
    await importOriginal<typeof import("electron-store")>();
  return {
    default: class extends ElectronStore {
      constructor(options: { cwd?: string }) {
        super({ cwd: path.join(dir, "app-data"), ...options });
      }
    },
  };
});
// What the other routes act through, which this one never reaches.
vi.mock("@/electron-main/lib/agent-completion-notifications", () => ({}));
vi.mock("@/electron-main/lib/image-model", () => ({
  effectiveImageModelURI: vi.fn(),
}));
vi.mock("@/electron-main/lib/notification-settings", () => ({}));
vi.mock("@/electron-main/lib/relaunch", () => ({}));
vi.mock("@/electron-main/lib/update-asker", () => ({}));
vi.mock("@/electron-main/lib/video-model", () => ({
  effectiveVideoModelURI: vi.fn(),
}));
vi.mock("@/electron-main/platform-api/base-url", () => ({}));
vi.mock("@/electron-main/tray/keeps-running", () => ({}));
vi.mock("@/electron-main/tray/login-item", () => ({}));
vi.mock("@/electron-main/tray/tray-host", () => ({}));
vi.mock("@/electron-main/windows/calling-window", () => ({}));
vi.mock("@/electron-main/windows/closed-pictures", () => ({}));
vi.mock("@/electron-main/windows/privacy-pane-steps", () => ({}));
afterAll(() => {
  fs.rmSync(dir, { force: true, recursive: true });
});

const MODEL = AIGatewayModelURI.Schema.parse(
  "anthropic/claude-sonnet-5?provider=anthropic&providerConfigId=pc_1",
);
// The route reads nothing of the context; the type asks for one.
const context = {} as InitialRPCContext;

it("tells a window the preferences without the values kept for builds from before the workspace had them", async () => {
  getWorkspacePreferences().set({
    defaultModelURI: MODEL,
    suggestNextMessage: false,
    theme: "dark",
  });

  const told = await call(preferences.get, {}, { context });

  expect(told).toMatchObject({ theme: "dark" });
  expect(told).not.toHaveProperty("defaultModelURI");
  expect(told).not.toHaveProperty("suggestNextMessage");
  expect(getWorkspacePreferences().store).toMatchObject({
    defaultModelURI: MODEL,
    suggestNextMessage: false,
  });
});
