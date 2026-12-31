import { FiltersEngine } from "@ghostery/adblocker";
import { type Session } from "electron";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { adBlockingReport, enableContentBlocking } from "./content-blocking";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn<(url: string) => Promise<Response>>(),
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
vi.mock("./content-blocking-worker?nodeWorker", () => ({
  default: (options: ConstructorParameters<typeof Worker>[1]) =>
    new Worker(new URL("content-blocking-worker.ts", import.meta.url), options),
}));

const ENGINE_FILE = "content-blocking-engine-3.bin";

describe("enableContentBlocking", () => {
  beforeEach(async () => {
    mocks.userData = await fs.mkdtemp(
      path.join(os.tmpdir(), "content-blocking-"),
    );
  });
  afterEach(async () => {
    await fs.rm(mocks.userData, { force: true, recursive: true });
  });

  it("keeps the engine it has when the scripts are not the ones chosen", async () => {
    const saved = path.join(mocks.userData, ENGINE_FILE);
    const engine = FiltersEngine.parse("||old.example^").serialize();
    await fs.writeFile(saved, engine);
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await fs.utimes(saved, eightDaysAgo, eightDaysAgo);
    const asked: string[] = [];
    mocks.fetch.mockImplementation((url) => {
      asked.push(url);
      return Promise.resolve(
        new Response(
          url.endsWith("resources.json")
            ? JSON.stringify({ redirects: [], scriptlets: [] })
            : "||new.example^",
        ),
      );
    });

    enableContentBlocking(
      // The only call it makes of the session.
      { registerPreloadScript: vi.fn() } as unknown as Session,
      () => false,
    );
    const before = eightDaysAgo.getTime();
    // Either way this settles: refused with a warning, or built anew.
    await vi.waitFor(
      () => {
        expect(
          mocks.warn.mock.calls.length > 0 ||
            (adBlockingReport().listsUpdatedAt ?? before) > before + 1000,
        ).toBe(true);
      },
      { timeout: 20_000 },
    );

    expect(adBlockingReport().listsUpdatedAt).toBeCloseTo(before, -1);
    expect(new Uint8Array(await fs.readFile(saved))).toEqual(engine);
    expect(String(mocks.warn.mock.calls[0]?.[1])).toContain("Expected SHA-256");
    // One commit, which no later push to that repository changes.
    expect(asked.filter((url) => url.includes("ghostery"))).toEqual([
      expect.stringMatching(/\/adblocker\/[0-9a-f]{40}\/.*resources\.json$/),
    ]);
  }, 30_000);
});
