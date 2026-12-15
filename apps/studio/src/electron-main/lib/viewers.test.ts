import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  dir: "",
  preferences: {} as Record<string, unknown>,
  viewersFlag: true,
}));
vi.mock("./get-workspace-folder", () => ({
  getWorkspaceFolder: () => state.dir,
}));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ info: vi.fn(), warn: vi.fn() }),
}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  getWorkspaceFeatures: () => ({
    context_ring: false,
    guides: false,
    viewers: state.viewersFlag,
  }),
  getWorkspacePreferences: () => ({
    get: (key: string) => state.preferences[key] ?? [],
    set: (key: string, value: unknown) => {
      state.preferences[key] = value;
    },
  }),
}));

const { handleViewerRequest, listViewers, setViewerEnabled } =
  await import("./viewers");

beforeEach(async () => {
  state.dir = await fs.mkdtemp(path.join(os.tmpdir(), "viewers-"));
  state.preferences = {};
  state.viewersFlag = true;
  const folder = path.join(state.dir, "Skills", "pixquare", "viewer");
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(
    path.join(folder, "viewer.json"),
    JSON.stringify({ extensions: ["px"], name: "Pixquare" }),
  );
  await fs.writeFile(path.join(folder, "index.html"), "<p>art</p>");
});

afterEach(async () => {
  await fs.rm(state.dir, { force: true, recursive: true });
});

const served = async () =>
  (
    await handleViewerRequest({
      request: new Request("instrument-local://viewer/pixquare/"),
      url: new URL("instrument-local://viewer/pixquare/"),
    })
  ).status;

describe("the Viewers flag", () => {
  it("lists and serves a viewer the person never turned off", async () => {
    expect((await listViewers()).map(({ enabled, id }) => ({ enabled, id })))
      .toMatchInlineSnapshot(`
        [
          {
            "enabled": true,
            "id": "pixquare",
          },
        ]
      `);
    expect(await served()).toBe(200);
  });

  it("leaves the workspace with no viewers while it is off, keeping which were turned off", async () => {
    setViewerEnabled("pixquare", false);
    state.viewersFlag = false;
    expect(await listViewers()).toEqual([]);
    expect(await served()).toBe(404);
    expect(state.preferences.viewersOff).toEqual(["pixquare"]);
  });
});

describe("turning a viewer off", () => {
  it("stops serving it until it is turned on again", async () => {
    setViewerEnabled("pixquare", false);
    expect(await served()).toBe(404);
    expect((await listViewers())[0]?.enabled).toBe(false);
    setViewerEnabled("pixquare", true);
    expect(await served()).toBe(200);
  });
});
