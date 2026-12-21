import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const quitHandlers: (() => void)[] = [];
const app = {
  getVersion: () => "1.0.0",
  on: (event: string, handler: () => void) => {
    if (event === "quit") {
      quitHandlers.push(handler);
    }
  },
  quit: () => {
    for (const handler of quitHandlers) {
      handler();
    }
  },
};
vi.mock("electron", () => ({ app, net: {} }));

const waitExitThenApplyUpdate = vi.fn();
const update = {
  DeltasToTarget: [],
  TargetFullRelease: {
    FileName: "app-2.0.0-full.nupkg",
    Size: 4,
    Version: "2.0.0",
  },
};
class UpdateManager {
  checkForUpdatesAsync = () => Promise.resolve(update);
  downloadUpdateAsync = () => {
    fs.writeFileSync(
      path.join(root, "packages", update.TargetFullRelease.FileName),
      "pkg!",
    );
    return Promise.resolve();
  };
  waitExitThenApplyUpdate = waitExitThenApplyUpdate;
}
vi.mock("./velopack", () => ({ loadVelopack: () => ({ UpdateManager }) }));

const { createVelopackPort } = await import("./update-velopack");

let root = "";

// A port with the update downloaded and checked, waiting to be installed.
async function staged() {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "velopack-port-"));
  fs.writeFileSync(path.join(root, "Update.exe"), "updater");
  fs.writeFileSync(path.join(root, "releases.latest.json"), "{}");
  const port = createVelopackPort({
    feed: root,
    getChannel: () => "latest",
    isActive: () => true,
    log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
    onInstall: vi.fn(),
    root,
    verify: () => Promise.resolve(),
  });
  port.configureFeed();
  const check = await port.checkForUpdates({ asked: false, download: true });
  await check?.downloadPromise;
  return port;
}

afterEach(() => {
  quitHandlers.length = 0;
  waitExitThenApplyUpdate.mockClear();
  fs.rmSync(root, { force: true, recursive: true });
});

describe("createVelopackPort", () => {
  it.each([
    { automatic: false, silent: false },
    { automatic: true, silent: true },
  ])(
    "applies an install with automatic $automatic and silent $silent, then relaunches",
    async ({ automatic, silent }) => {
      const port = await staged();
      port.install({ automatic });
      expect(waitExitThenApplyUpdate).toHaveBeenCalledExactlyOnceWith(
        update,
        silent,
        true,
      );
    },
  );

  it("applies a waiting update silently on an ordinary quit, without relaunching", async () => {
    await staged();
    app.quit();
    expect(waitExitThenApplyUpdate).toHaveBeenCalledExactlyOnceWith(
      update,
      true,
      false,
    );
  });
});
