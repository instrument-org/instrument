import { expect, it, vi } from "vitest";

import { appWindowOptions, pageHostOptions } from "./app-window-options";

vi.mock("@/electron-main/lib/app-session", () => ({ getAppSession: vi.fn() }));
vi.mock("@/electron-main/lib/system-country", () => ({
  systemRegionArguments: () => [],
}));
vi.mock("@/electron-main/lib/workspace-process-launch", () => ({
  workspacePortArguments: () => ["--workspace-port"],
}));
vi.mock("@/electron-main/lib/theme-utils", () => ({
  getBackgroundColor: () => "#fff",
}));
vi.mock("@/electron-main/stores/workspace/window-state", () => ({
  getAppZoom: () => 1,
  getWindowState: vi.fn(),
}));
vi.mock("@/electron-main/windows/caption-buttons", () => ({
  captionOverlay: vi.fn(),
}));
vi.mock("@/electron-main/windows/on-screen", () => ({
  isDrivenInstance: () => false,
}));

it("starts only an app window's page with the way to reach the workspace", () => {
  const bounds = { height: 840, width: 1240, x: 0, y: 0 };
  expect(
    appWindowOptions("app", { bounds, isSpare: false }).webPreferences
      ?.additionalArguments,
  ).toContain("--workspace-port");
  expect(pageHostOptions().webPreferences?.additionalArguments).not.toContain(
    "--workspace-port",
  );
});
