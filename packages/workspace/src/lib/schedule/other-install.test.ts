import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { chatSchedule, setChatSchedule } from "../chat-settings";
import { type DeviceFile, writeDeviceFile } from "../records/device-file";
import { DeviceIdSchema } from "../records/device-id";
import {
  DEVICE_STATUS_STALE_MS,
  type DeviceStatus,
  writeDeviceStatusFile,
} from "../records/device-status-file";
import { otherInstall, takeOverSchedule } from "./other-install";

const HERE = DeviceIdSchema.parse("dev_7Q2M4K9X");
const BEFORE = DeviceIdSchema.parse("dev_BEF0RE00");
const PREVIEW = DeviceIdSchema.parse("dev_1PREV1EW");
const NOW = Date.parse("2026-12-15T12:00:00Z");

const MAC = {
  hardware: "hw-1",
  home: "/Users/mac-user",
  name: "MacBook",
  platform: "darwin",
};

let devicesDir: string;

beforeEach(() => {
  devicesDir = fs.mkdtempSync(path.join(os.tmpdir(), "devices-"));
});

afterEach(() => {
  fs.rmSync(devicesDir, { force: true, recursive: true });
});

async function install(
  device: typeof HERE,
  {
    state,
    ...file
  }: Partial<Omit<DeviceFile, "form">> & { state?: DeviceStatus["state"] } = {},
) {
  await writeDeviceFile({
    device,
    devicesDir,
    file: { ...MAC, ...file },
    now: new Date(NOW),
  });
  if (state) {
    await writeDeviceStatusFile({
      device,
      devicesDir,
      status: {
        app: "3.2.0",
        busy: 0,
        locked: false,
        power: "plugged-in",
        since: new Date(NOW),
        state,
        takesTasks: false,
      },
      writtenAt: new Date(NOW),
    });
  }
}

const standing = (settledMs: number) =>
  otherInstall({
    device: BEFORE,
    deviceId: HERE,
    devicesDir,
    now: NOW,
    settledMs,
  });

it.each([
  { from: 0, state: "closed" },
  { from: DEVICE_STATUS_STALE_MS, state: "asleep" },
  { from: DEVICE_STATUS_STALE_MS, state: undefined },
  { from: Number.POSITIVE_INFINITY, state: "awake" },
] as const)(
  "has another install on this computer that says $state left once this one has been up for $from ms",
  async ({ from, state }) => {
    await install(HERE);
    // Named otherwise since, which leaves it the same computer.
    await install(BEFORE, { name: "Old name", ...(state && { state }) });
    expect(await standing(Math.min(from - 1, Number.MAX_SAFE_INTEGER))).toBe(
      "running",
    );
    if (from !== Number.POSITIVE_INFINITY) {
      expect(await standing(from)).toBe("left");
    }
  },
);

it.each([
  { hardware: "hw-2", what: "another computer of the same name" },
  { hardware: undefined, what: "one that names no hardware" },
])("says nothing of $what", async ({ hardware }) => {
  await install(HERE);
  await install(BEFORE, { hardware, state: "closed" });
  expect(await standing(DEVICE_STATUS_STALE_MS)).toBeUndefined();
});

it("leaves a schedule to the first of several installs running on this computer", async () => {
  await install(HERE);
  await install(BEFORE, { state: "closed" });
  await install(PREVIEW, { state: "awake" });
  expect(await standing(DEVICE_STATUS_STALE_MS)).toBe("running");
  await install(PREVIEW, { state: "closed" });
  expect(await standing(DEVICE_STATUS_STALE_MS)).toBe("left");
});

it("moves the schedule from the install it is on, and leaves one that has moved since", async () => {
  const chatId = await chatFor(StoreId.newSessionId());
  const schedule = {
    name: "Morning news",
    paused: false,
    rule: {
      recurrenceRules: [{ frequency: "daily" as const }],
      start: "2099-01-01T08:00:00",
      timeZone: "America/New_York",
    },
    runsOn: BEFORE,
  };
  (await setChatSchedule(chatId, schedule))._unsafeUnwrap();
  const move = { chatId, deviceId: HERE, from: BEFORE };
  expect(await takeOverSchedule({ ...move, from: PREVIEW })).toBe(false);
  expect(await takeOverSchedule(move)).toBe(true);
  expect((await chatSchedule(chatId))?.schedule).toEqual({
    ...schedule,
    runsOn: HERE,
  });
});
