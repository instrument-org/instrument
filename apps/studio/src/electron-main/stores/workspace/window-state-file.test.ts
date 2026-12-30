import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The store and its file are real; the folder is this test's.
const dir = vi.hoisted(() => ({ window: "" }));
vi.mock("electron", () => ({
  app: { getPath: () => dir.window, getVersion: () => "1" },
  screen: {},
}));
// The log's file is written a beat later, in that folder as it is removed.
vi.mock("@/electron-main/lib/electron-logger", () => {
  const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };
  return { createScopedLogger: () => logger, logger };
});
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  workspaceWindowDir: () => dir.window,
}));
vi.mock("./kept-state", () => ({ getKeptState: () => undefined }));

beforeEach(() => {
  dir.window = fs.mkdtempSync(path.join(os.tmpdir(), "window-state-"));
  vi.resetModules();
});
afterEach(() => {
  fs.rmSync(dir.window, { force: true, recursive: true });
});

const GOOD = JSON.stringify({
  openIds: ["win-2", "app"],
  windows: { app: { isMaximized: true } },
});

it.each([
  { opens: ["win-2", "app"], text: GOOD, what: "whole" },
  { opens: [], text: GOOD.slice(0, 30), what: "cut short" },
  { opens: [], text: "[]", what: "of another shape" },
  {
    opens: ["app"],
    text: '{"openIds":["app"],"windows":"none"}',
    what: "odd in one value, which goes alone",
  },
])("launches with a file that is $what", async ({ opens, text }) => {
  fs.writeFileSync(path.join(dir.window, "window-state.json"), text);
  const { rememberWindowInFront, rememberedWindowIds } =
    await import("./window-state");
  expect(rememberedWindowIds("app").open).toEqual(opens);
  rememberWindowInFront("app");
  expect(rememberedWindowIds("app").open.at(-1)).toBe("app");
});
