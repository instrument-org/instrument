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
    get: (key: string) => state.preferences[key] ?? {},
    set: (key: string, value: unknown) => {
      state.preferences[key] = value;
    },
  }),
}));

const { chooseViewer, handleViewerRequest, listViewers, viewerFor } =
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
  it("lists and serves a viewer while it is on", async () => {
    expect((await listViewers()).map(({ id }) => id)).toEqual(["pixquare"]);
    expect(await served()).toBe(200);
  });

  it("leaves the workspace with no viewers while it is off", async () => {
    state.viewersFlag = false;
    expect(await listViewers()).toEqual([]);
    expect(await served()).toBe(404);
  });
});

describe("the viewer a file is shown with", () => {
  it("follows what the person picked for its type in View With", async () => {
    const file = path.join(state.dir, "art.px");
    expect((await viewerFor(file))?.id).toBe("pixquare");
    chooseViewer("px", "built-in");
    expect(await viewerFor(file)).toBeUndefined();
    chooseViewer("px", "pixquare");
    expect((await viewerFor(file))?.id).toBe("pixquare");
  });
});

describe("a viewer's folder", () => {
  const get = (rest: string, origin?: string) =>
    handleViewerRequest({
      request: new Request(`instrument-local://viewer/pixquare/${rest}`, {
        headers: origin === undefined ? {} : { Origin: origin },
      }),
      url: new URL(`instrument-local://viewer/pixquare/${rest}`),
    });

  it("serves the files in it to the viewer's opaque origin, and nothing above it or hidden", async () => {
    const folder = path.join(state.dir, "Skills", "pixquare", "viewer");
    await fs.mkdir(path.join(folder, "lib"));
    await fs.writeFile(path.join(folder, "lib", "decode.js"), "postMessage(1)");
    await fs.writeFile(path.join(folder, ".secret"), "x");
    await fs.writeFile(
      path.join(state.dir, "Skills", "pixquare", "SKILL.md"),
      "x",
    );
    const script = await get("lib/decode.js", "null");
    expect(script.status).toBe(200);
    expect(script.headers.get("Content-Type")).toBe(
      "text/javascript; charset=utf-8",
    );
    expect(script.headers.get("Access-Control-Allow-Origin")).toBe("null");
    expect(
      (await get("lib/decode.js", "instrument-local://app")).headers.get(
        "Access-Control-Allow-Origin",
      ),
    ).toBeNull();
    expect(await script.text()).toBe("postMessage(1)");
    for (const rest of [".secret", "..%2FSKILL.md", "lib/..%2F..%2FSKILL.md"]) {
      expect((await get(rest)).status).toBe(404);
    }
  });

  // Making a link takes a privilege Windows accounts lack by default.
  it.skipIf(process.platform === "win32")(
    "serves nothing a link in it leads out to, its HTML and icon included",
    async () => {
      const folder = path.join(state.dir, "Skills", "pixquare", "viewer");
      const outside = path.join(state.dir, "outside");
      await fs.mkdir(outside);
      await fs.writeFile(path.join(outside, "keys.json"), "secret");
      await fs.symlink(
        path.join(outside, "keys.json"),
        path.join(folder, "data.json"),
      );
      await fs.symlink(outside, path.join(folder, "lib"));
      await fs.symlink(
        path.join(outside, "keys.json"),
        path.join(folder, "icon.svg"),
      );
      await fs.writeFile(
        path.join(folder, "viewer.json"),
        JSON.stringify({
          extensions: ["px"],
          icon: "icon.svg",
          name: "Pixquare",
        }),
      );
      for (const rest of ["data.json", "lib/keys.json", "icon"]) {
        expect((await get(rest, "null")).status).toBe(404);
      }
      await fs.rm(path.join(folder, "index.html"));
      await fs.symlink(
        path.join(outside, "keys.json"),
        path.join(folder, "index.html"),
      );
      expect((await get("")).status).toBe(404);
      expect(await listViewers()).toEqual([]);
    },
  );

  it("is a new version when a file its HTML loads is written, not when its sample is", async () => {
    const folder = path.join(state.dir, "Skills", "pixquare", "viewer");
    await fs.writeFile(
      path.join(folder, "viewer.json"),
      JSON.stringify({
        extensions: ["px"],
        name: "Pixquare",
        sample: "sample.px",
      }),
    );
    await fs.mkdir(path.join(folder, "lib"));
    const script = path.join(folder, "lib", "decode.js");
    const sample = path.join(folder, "sample.px");
    await fs.writeFile(script, "1");
    await fs.writeFile(sample, "1");
    const version = async () => (await listViewers())[0]?.version;
    const before = await version();
    await fs.utimes(sample, new Date(), new Date(Date.now() + 60_000));
    expect(await version()).toBe(before);
    await fs.utimes(script, new Date(), new Date(Date.now() + 30_000));
    expect(await version()).toBeGreaterThan(before ?? 0);
  });
});
