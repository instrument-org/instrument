import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DEVICE_FILE_NAME } from "./device-file";
import { DeviceIdSchema } from "./device-id";
import { writeDeviceStatusFile } from "./device-status-file";
import { listWorkspaceDevices } from "./workspace-devices";

const here = DeviceIdSchema.parse("dev_7Q2M4K9X");
const desk = DeviceIdSchema.parse("dev_0THERC0M");
const phone = DeviceIdSchema.parse("dev_P40NE111");
const now = new Date("2026-12-15T12:00:00.000Z");

let devicesDir: string;

beforeEach(() => {
  devicesDir = fs.mkdtempSync(path.join(os.tmpdir(), "devices-"));
});

afterEach(() => {
  fs.rmSync(devicesDir, { force: true, recursive: true });
});

function describes(id: string, file: object) {
  fs.mkdirSync(path.join(devicesDir, id), { recursive: true });
  fs.writeFileSync(
    path.join(devicesDir, id, DEVICE_FILE_NAME),
    JSON.stringify(file),
  );
}

describe("listWorkspaceDevices", () => {
  it("lists this device first, then the rest by name, each with its form and state", async () => {
    const seenAt = now.toISOString();
    describes(here, {
      form: "laptop",
      name: "Studio",
      platform: "darwin",
      seenAt,
    });
    describes(desk, {
      form: "desktop",
      name: "Attic PC",
      platform: "win32",
      seenAt,
    });
    describes(phone, { name: "Alex's iPhone", platform: "ios" });
    await writeDeviceStatusFile({
      device: desk,
      devicesDir,
      status: {
        app: "3.2.0",
        busy: 0,
        locked: false,
        power: "plugged-in",
        since: now,
        state: "awake",
        takesTasks: true,
      },
      writtenAt: now,
    });

    const listed = await listWorkspaceDevices({
      device: here,
      devicesDir,
      now: now.getTime(),
    });

    expect(
      listed.map(({ form, name, state, thisDevice }) => ({
        form,
        name,
        state: state?.state,
        takesTasks: state?.takesTasks,
        thisDevice,
      })),
    ).toEqual([
      {
        form: "laptop",
        name: "Studio",
        state: undefined,
        takesTasks: undefined,
        thisDevice: true,
      },
      {
        form: "phone",
        name: "Alex's iPhone",
        state: undefined,
        takesTasks: undefined,
        thisDevice: false,
      },
      {
        form: "desktop",
        name: "Attic PC",
        state: "awake",
        takesTasks: true,
        thisDevice: false,
      },
    ]);
  });

  it("leaves out a form a later build wrote that this one does not know", async () => {
    describes(here, {
      form: "tablet",
      name: "Studio",
      platform: "darwin",
      seenAt: now.toISOString(),
    });
    const [only] = await listWorkspaceDevices({
      device: here,
      devicesDir,
      now: now.getTime(),
    });
    expect(only).toMatchObject({ name: "Studio" });
    expect(only).not.toHaveProperty("form");
  });
});
