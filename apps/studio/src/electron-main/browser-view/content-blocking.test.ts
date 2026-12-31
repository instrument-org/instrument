import { FiltersEngine } from "@ghostery/adblocker";
import { type Session } from "electron";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn<(url: string) => Promise<Response>>(),
  pin: { commit: "c".repeat(40), date: "2026-08-14", sha256: "" },
  userData: "",
  warn: vi.fn(),
}));

vi.mock("electron", () => ({
  app: { getPath: () => mocks.userData, on: vi.fn() },
  ipcMain: { handle: vi.fn() },
  net: { fetch: mocks.fetch },
}));
vi.mock("@/electron-main/lib/electron-logger", () => ({
  logger: { scope: () => ({ warn: mocks.warn }) },
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn() },
}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  getWorkspacePreferences: vi.fn(),
}));
vi.mock("./content-blocking-scripts.json", () => ({ default: mocks.pin }));
vi.mock("./content-blocking-worker?nodeWorker", () => ({
  default: (options: ConstructorParameters<typeof Worker>[1]) =>
    new Worker(new URL("content-blocking-worker.ts", import.meta.url), options),
}));

const ENGINE_FILE = "content-blocking-engine-3.bin";
const SCRIPTS = JSON.stringify({ redirects: [], scriptlets: [] });
mocks.pin.sha256 = createHash("sha256").update(SCRIPTS).digest("hex");

const MIRROR = "releases.instrument.work";
const GHOSTERY = "raw.githubusercontent.com";
const DAY_MS = 24 * 60 * 60 * 1000;

describe("enableContentBlocking", () => {
  let saved = "";

  beforeEach(async () => {
    vi.resetModules();
    mocks.warn.mockReset();
    mocks.userData = await fs.mkdtemp(
      path.join(os.tmpdir(), "content-blocking-"),
    );
    saved = path.join(mocks.userData, ENGINE_FILE);
  });
  afterEach(async () => {
    await fs.rm(mocks.userData, { force: true, recursive: true });
  });

  /** An engine on disk, `days` old, holding the scripts `sha256` names. */
  async function saveEngine(days: number, sha256: string) {
    const engine = FiltersEngine.parse("||old.example^");
    engine.updateResources(SCRIPTS, sha256);
    const bytes = engine.serialize();
    await fs.writeFile(saved, bytes);
    const then = new Date(Date.now() - days * DAY_MS);
    await fs.utimes(saved, then, then);
    return bytes;
  }

  /** The hosts asked for the scripts, in order, each answered with `scripts[host]`. */
  function serve(scripts: Record<string, string | undefined>) {
    const asked: string[] = [];
    mocks.fetch.mockImplementation((url) => {
      if (!url.endsWith("/resources.json")) {
        return Promise.resolve(new Response("||new.example^"));
      }
      expect(url).toContain(`/${mocks.pin.commit}/`);
      const { host } = new URL(url);
      asked.push(host);
      const served = scripts[host];
      return Promise.resolve(
        served === undefined
          ? new Response(null, { status: 404 })
          : new Response(served),
      );
    });
    return asked;
  }

  async function launch() {
    const { adBlockingReport, enableContentBlocking } =
      await import("./content-blocking");
    enableContentBlocking(
      // The only call it makes of the session.
      { registerPreloadScript: vi.fn() } as unknown as Session,
      () => false,
    );
    return adBlockingReport;
  }

  /** The SHA-256 of the scripts the engine on disk holds, once it is not `before`. */
  const rebuilt = (before?: Uint8Array) =>
    vi.waitFor(
      async () => {
        const bytes = new Uint8Array(await fs.readFile(saved));
        expect(bytes).not.toEqual(before);
        return FiltersEngine.deserialize(bytes).resources.checksum;
      },
      { timeout: 20_000 },
    );

  it("keeps the engine it has when neither host has the pinned scripts", async () => {
    const engine = await saveEngine(8, mocks.pin.sha256);
    const asked = serve({ [GHOSTERY]: "{}", [MIRROR]: "{}" });

    const report = await launch();
    await vi.waitFor(() => expect(mocks.warn).toHaveBeenCalled(), {
      timeout: 20_000,
    });

    expect(asked).toEqual([MIRROR, GHOSTERY]);
    expect(String(mocks.warn.mock.calls[0]?.[1])).toContain("Expected SHA-256");
    expect(new Uint8Array(await fs.readFile(saved))).toEqual(engine);
    expect(report().listsUpdatedAt).toBeLessThan(Date.now() - 7 * DAY_MS);
  }, 30_000);

  it.each([
    { asked: [MIRROR], served: { [MIRROR]: SCRIPTS }, when: "from the mirror" },
    {
      asked: [MIRROR, GHOSTERY],
      served: { [GHOSTERY]: SCRIPTS },
      when: "from Ghostery when the mirror lacks them",
    },
    {
      asked: [MIRROR, GHOSTERY],
      served: { [GHOSTERY]: SCRIPTS, [MIRROR]: "{}" },
      when: "from Ghostery when the mirror has other bytes",
    },
  ])(
    "takes the scripts $when",
    async ({ asked, served }) => {
      const hosts = serve(served);
      await launch();
      expect(await rebuilt()).toBe(mocks.pin.sha256);
      expect(hosts).toEqual(asked);
    },
    30_000,
  );

  it("replaces a day-old engine that holds other scripts, serving it until then", async () => {
    const engine = await saveEngine(1, "0".repeat(64));
    serve({ [MIRROR]: SCRIPTS });

    const report = await launch();
    await vi.waitFor(() => expect(report().listsUpdatedAt).not.toBeNull());
    expect(await rebuilt(engine)).toBe(mocks.pin.sha256);
  }, 30_000);
});
