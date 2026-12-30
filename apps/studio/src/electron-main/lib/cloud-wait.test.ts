import { newDeviceId } from "@instrument-org/workspace/device";
import { localRecordsLayout } from "@instrument-org/workspace/launch";
import { type CopierClient } from "@instrument-org/workspace/local-records";
import ms from "ms";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { beginCloudWait, cloudWaitedFor, followCloudWait } from "./cloud-wait";

const state = vi.hoisted(() => ({ since: null as null | number }));

vi.mock("@/electron-main/stores/workspace/state", () => ({
  readCloudWaitSince: () => state.since,
  writeCloudWaitSince: (since: null | number) => {
    state.since = since;
  },
}));
vi.mock("./workspace-cloud", () => ({
  workspaceCloudService: () => "icloud-drive",
}));

type Status = Parameters<Parameters<CopierClient["onStatus"]>[0]>[0];

const DEVICE = newDeviceId();
let machineDir: string;
let say: (status: Partial<Status>) => void;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  machineDir = fs.mkdtempSync(path.join(tmpdir(), "cloud-wait-"));
  const listeners: ((status: Status) => void)[] = [];
  followCloudWait({
    client: {
      onStatus: (listener) => {
        listeners.push(listener);
        return () => undefined;
      },
    },
    deviceId: DEVICE,
    machineDir,
  });
  say = (status) => {
    for (const listener of listeners) {
      listener({
        arriving: [],
        arrivingTotal: 0,
        downloads: 0,
        failed: [],
        folderMissing: false,
        heldUp: false,
        lookedOnce: true,
        toSend: 0,
        ...status,
      });
    }
  };
  deviceShows(DEVICE);
  beginCloudWait();
});

afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(machineDir, { force: true, recursive: true });
});

function deviceShows(device: string) {
  const { devicesDir } = localRecordsLayout(machineDir);
  fs.mkdirSync(path.join(devicesDir, device), { recursive: true });
}

it("waits until a look after another device's folder is here finds nothing arriving", () => {
  // Looks through a folder only this device has written in.
  say({ syncedAt: 1 });
  say({ syncedAt: 2 });
  expect(cloudWaitedFor()).toBe("icloud-drive");

  deviceShows(newDeviceId());
  say({ syncedAt: 3 });
  // Between two chats of a look nothing is arriving either.
  say({ arriving: ["2026-01-05-plans"], syncedAt: 3 });
  say({ syncedAt: 4 });
  // Something else in the status changed, with no look since.
  say({ failed: [{ chat: "2026-01-05-plans", error: "" }], syncedAt: 4 });
  expect(cloudWaitedFor()).toBe("icloud-drive");

  say({ syncedAt: 5 });
  expect(cloudWaitedFor()).toBeNull();
});

it("waits a day at most for a folder no other device shows up in", () => {
  vi.setSystemTime(Date.now() + ms("23 hours"));
  expect(cloudWaitedFor()).toBe("icloud-drive");
  vi.setSystemTime(Date.now() + ms("1 hour"));
  expect(cloudWaitedFor()).toBeNull();
});
