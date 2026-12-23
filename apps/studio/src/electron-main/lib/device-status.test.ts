import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startDeviceStatus, writeDeviceStatusClosed } from "./device-status";

const folder = vi.hoisted(() => ({ devicesDir: "" }));

vi.mock(
  import("electron"),
  () =>
    ({
      app: { getVersion: () => "0.0.0-test" },
      powerMonitor: {
        getSystemIdleState: () => "active",
        isOnBatteryPower: () => false,
        on: vi.fn(),
      },
    }) as never,
);
vi.mock(
  import("@instrument-org/workspace/electron"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    readDarkWake: () => Promise.resolve(undefined),
    runningDevicesFolder: () => ({ devicesDir: folder.devicesDir }) as never,
  }),
);
// The model listing is its own test; here it would load the key store.
vi.mock(import("./device-models"), () => ({ startDeviceModels: vi.fn() }));

vi.mock(import("./electron-logger"), () => ({
  createScopedLogger: () =>
    ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }) as never,
}));

const testStartedAt = Date.now();
const HERE = "dev_AAAAAAAA";
const OTHER_COMPUTER = "dev_BBBBBBBB";

beforeEach(async () => {
  folder.devicesDir = await fs.mkdtemp(
    path.join(os.tmpdir(), "device-status-"),
  );
});

afterEach(async () => {
  writeDeviceStatusClosed();
  await fs.rm(folder.devicesDir, { force: true, recursive: true });
});

describe("startDeviceStatus", () => {
  it("says it takes tasks, and since when it has run, once a second computer uses the folder, with no flag on", async () => {
    await fs.mkdir(path.join(folder.devicesDir, OTHER_COMPUTER));
    await fs.writeFile(
      path.join(folder.devicesDir, OTHER_COMPUTER, "device.json"),
      JSON.stringify({
        name: "Studio",
        platform: "darwin",
        seenAt: new Date().toISOString(),
      }),
    );

    startDeviceStatus({
      countBusy: () => Promise.resolve(0),
      deviceId: HERE as never, // a well-formed device id, checked by the file's writer
    });

    const file = path.join(folder.devicesDir, HERE, "status.json");
    const status = await vi.waitFor(async () => {
      const read = JSON.parse(await fs.readFile(file, "utf8")) as {
        launchedAt: string;
      };
      expect(read).toMatchObject({ state: "awake", takesTasks: true });
      return read;
    });
    // A turn of this launch is never older than it.
    expect(Date.parse(status.launchedAt)).toBeLessThan(testStartedAt);
  });
});
