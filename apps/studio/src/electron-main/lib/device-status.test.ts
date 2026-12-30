import { DeviceIdSchema } from "@instrument-org/workspace/device";
import { type CopierClient } from "@instrument-org/workspace/local-records";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startMainPlace } from "@/tests/main-place";

import { startDeviceStatus, writeDeviceStatusClosed } from "./device-status";
import { emitHostStarted, emitHostStoppedForGood } from "./workspace-host-runs";

/** What the status does as the system sleeps, wakes, locks or changes power, by event. */
const powerListeners = new Map<string, () => void>();

vi.mock(
  import("electron"),
  () =>
    ({
      app: { getVersion: () => "0.0.0-test" },
      powerMonitor: {
        getSystemIdleState: () => "active",
        isOnBatteryPower: () => false,
        on: (event: string, listener: () => void) => {
          powerListeners.set(event, listener);
        },
      },
    }) as never,
);
vi.mock("@instrument-org/workspace/device", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@instrument-org/workspace/device")
  >()),
  readDarkWake: () => Promise.resolve(undefined),
}));
// The model listing is its own test; here it would load the key store.

vi.mock("./capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));
vi.mock(import("./electron-logger"), () => ({
  createScopedLogger: () =>
    ({ error: vi.fn(), info: vi.fn(), warn: vi.fn() }) as never,
}));

const testStartedAt = Date.now();
const HERE = DeviceIdSchema.parse("dev_AAAAAAAA");
const OTHER_COMPUTER = "dev_BBBBBBBB";

let rootDir = "";
let copier: CopierClient;
/** The devices folder in main's place, with no workspace places installed. */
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

/** Has a second computer use the workspace, which is when this one's status is written. */
async function addOtherComputer(): Promise<void> {
  await fs.mkdir(path.join(devicesDir(), OTHER_COMPUTER), { recursive: true });
  await fs.writeFile(
    path.join(devicesDir(), OTHER_COMPUTER, "device.json"),
    JSON.stringify({
      name: "Studio",
      platform: "darwin",
      seenAt: new Date().toISOString(),
    }),
  );
}

/** What this computer's status file holds once it says `expected`. */
function statusSaying(
  expected: Record<string, unknown>,
): Promise<{ launchedAt: string }> {
  const file = path.join(devicesDir(), HERE, "status.json");
  // Seeing the second computer's folder and writing the file are both disk
  // work, slower than waitFor's own second on a busy computer.
  return vi.waitFor(
    async () => {
      const read = JSON.parse(await fs.readFile(file, "utf8")) as {
        launchedAt: string;
      };
      expect(read).toMatchObject(expected);
      return read;
    },
    { timeout: 10_000 },
  );
}

describe("startDeviceStatus", () => {
  it("says it takes tasks, and since when it has run, once a second computer uses the folder, with no flag on", async () => {
    await addOtherComputer();
    startDeviceStatus({
      chatsStopped: () => false,
      countBusy: () => Promise.resolve(0),
      deviceId: HERE,
    });

    const status = await statusSaying({ state: "awake", takesTasks: true });
    // A turn of this launch is never older than it.
    expect(Date.parse(status.launchedAt)).toBeLessThan(testStartedAt);
  });

  it("says it is closed from when its chats stop for good, whatever happens next, until they run again", async () => {
    await addOtherComputer();
    let count = () => Promise.resolve(1);
    startDeviceStatus({
      chatsStopped: () => false,
      countBusy: () => count(),
      deviceId: HERE,
    });
    await statusSaying({ busy: 1, inUse: true, state: "awake" });

    // A turn that wrote its last just before it was cut off.
    const lastWrote = Date.now();
    count = () => Promise.reject(new Error("No run answers"));
    await vi.waitFor(() => {
      expect(Date.now()).toBeGreaterThan(lastWrote);
    });
    emitHostStoppedForGood();
    const stopped = await statusSaying({ busy: 0, state: "closed" });
    expect(stopped).not.toHaveProperty("inUse");
    expect(Date.parse(stopped.launchedAt)).toBeGreaterThan(lastWrote);

    powerListeners.get("suspend")?.();
    powerListeners.get("resume")?.();
    powerListeners.get("lock-screen")?.();
    expect(await statusSaying({ locked: true })).toMatchObject({
      launchedAt: stopped.launchedAt,
      state: "closed",
    });

    count = () => Promise.resolve(2);
    emitHostStarted(5);
    const again = await statusSaying({ busy: 2, inUse: true, state: "awake" });
    expect(again.launchedAt).toBe(stopped.launchedAt);
  });

  it("starts closed where its chats stopped for good before it did", async () => {
    await addOtherComputer();
    startDeviceStatus({
      chatsStopped: () => true,
      countBusy: () => Promise.reject(new Error("No run answers")),
      deviceId: HERE,
    });

    const status = await statusSaying({ busy: 0, state: "closed" });
    expect(Date.parse(status.launchedAt)).toBeGreaterThanOrEqual(testStartedAt);
  });
});
