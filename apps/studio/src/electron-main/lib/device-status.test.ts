import {
  type CopierClient,
  DeviceIdSchema,
} from "@instrument-org/workspace/electron";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startMainPlace } from "@/tests/main-place";

import { startDeviceStatus, writeDeviceStatusClosed } from "./device-status";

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
vi.mock("@instrument-org/workspace/electron", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@instrument-org/workspace/electron")
  >()),
  readDarkWake: () => Promise.resolve(undefined),
}));
// The model listing is its own test; here it would load the key store.
vi.mock(import("./device-models"), () => ({ startDeviceModels: vi.fn() }));

vi.mock(import("./electron-logger"), () => ({
  createScopedLogger: () =>
    ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }) as never,
}));

const testStartedAt = Date.now();
const HERE = DeviceIdSchema.parse("dev_AAAAAAAA");
const OTHER_COMPUTER = "dev_BBBBBBBB";

let rootDir = "";
let copier: CopierClient;
/** The devices folder in main's place, with no workspace config set. */
const devicesDir = () => copier.localDir;

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "device-status-"));
  copier = startMainPlace({ device: HERE, rootDir });
});

afterEach(async () => {
  writeDeviceStatusClosed();
  copier.stop();
  await fs.rm(rootDir, { force: true, recursive: true });
});

describe("startDeviceStatus", () => {
  it("says it takes tasks, and since when it has run, once a second computer uses the folder, with no flag on", async () => {
    await fs.mkdir(path.join(devicesDir(), OTHER_COMPUTER), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(devicesDir(), OTHER_COMPUTER, "device.json"),
      JSON.stringify({
        name: "Studio",
        platform: "darwin",
        seenAt: new Date().toISOString(),
      }),
    );

    startDeviceStatus({
      countBusy: () => Promise.resolve(0),
      deviceId: HERE,
    });

    const file = path.join(devicesDir(), HERE, "status.json");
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
