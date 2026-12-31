import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DEVICE_FILE_NAME } from "./device-file";
import { DeviceIdSchema } from "./device-id";
import { writeDeviceModelsFile } from "./device-models-file";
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
  it("gives each computer the models its file lists, and none where it has no file", async () => {
    const seenAt = now.toISOString();
    describes(here, { name: "Studio", platform: "darwin", seenAt });
    describes(desk, { name: "Attic PC", platform: "win32", seenAt });
    const models = [{ id: "gpt-6.3", name: "GPT 6.3", provider: "openai" }];
    await writeDeviceModelsFile({ device: desk, devicesDir, models });

    const listed = await listWorkspaceDevices({
      device: here,
      devicesDir,
      now: now.getTime(),
    });

    expect(listed.map(({ models: each, name }) => ({ each, name }))).toEqual([
      { each: undefined, name: "Studio" },
      { each: models, name: "Attic PC" },
    ]);
  });

  it("lists this device first, then the other computers by name, each with its form and state", async () => {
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
        form: "desktop",
        name: "Attic PC",
        state: "awake",
        takesTasks: true,
        thisDevice: false,
      },
    ]);
  });

  it("lists one row for devices on one computer, the awake one over a newer closed one", async () => {
    const preview = DeviceIdSchema.parse("dev_PREV1EW1");
    const installed = DeviceIdSchema.parse("dev_1NSTA11D");
    const laptop = {
      home: "/Users/mac-user",
      name: "Alex’s MacBook Air",
      platform: "darwin",
    };
    describes(here, {
      name: "Studio",
      platform: "darwin",
      seenAt: now.toISOString(),
    });
    describes(installed, { ...laptop, seenAt: "2026-12-10T12:00:00.000Z" });
    describes(preview, { ...laptop, seenAt: "2026-12-14T12:00:00.000Z" });
    const status = {
      app: "3.2.0",
      busy: 0,
      locked: false,
      power: "battery" as const,
      takesTasks: false,
    };
    await writeDeviceStatusFile({
      device: installed,
      devicesDir,
      status: {
        ...status,
        since: new Date("2026-12-15T08:00:00.000Z"),
        state: "awake",
      },
      writtenAt: now,
    });
    await writeDeviceStatusFile({
      device: preview,
      devicesDir,
      status: {
        ...status,
        since: new Date("2026-12-15T10:00:00.000Z"),
        state: "closed",
      },
      writtenAt: new Date("2026-12-15T10:00:00.000Z"),
    });

    const listed = await listWorkspaceDevices({
      device: here,
      devicesDir,
      now: now.getTime(),
    });

    expect(listed.map(({ device, installs }) => [device, installs])).toEqual([
      [here, []],
      [installed, [preview]],
    ]);
  });

  it("lists this device over another on the same computer", async () => {
    const other = DeviceIdSchema.parse("dev_0THER111");
    const laptop = {
      home: "/Users/mac-user",
      name: "Studio",
      platform: "darwin",
    };
    describes(here, { ...laptop, seenAt: "2026-12-01T12:00:00.000Z" });
    describes(other, { ...laptop, seenAt: now.toISOString() });

    const listed = await listWorkspaceDevices({
      device: here,
      devicesDir,
      now: now.getTime(),
    });

    expect(listed.map(({ device }) => device)).toEqual([here]);
  });

  it("counts as this computer's other installs only those that name its hardware", async () => {
    const earlier = DeviceIdSchema.parse("dev_EAR11ER1");
    const unsure = DeviceIdSchema.parse("dev_0THER111");
    const file = {
      home: "/Users/mac-user",
      name: "Studio",
      platform: "darwin",
      seenAt: now.toISOString(),
    };
    describes(here, { ...file, hardware: "hw-1" });
    describes(earlier, { ...file, hardware: "hw-1" });
    describes(unsure, file);

    const listed = await listWorkspaceDevices({
      device: here,
      devicesDir,
      now: now.getTime(),
    });

    expect(listed.map(({ device, installs }) => [device, installs])).toEqual([
      [here, [earlier]],
    ]);
  });

  it.each([
    {
      devices: [
        { hardware: "hw-1", name: "MacBook" },
        { hardware: "hw-1", name: "Kitchen Mac" },
      ],
      listed: 1,
      what: "one computer reinstalled and then renamed",
    },
    {
      devices: [
        { hardware: "hw-1", name: "MacBook" },
        { hardware: "hw-2", name: "MacBook" },
      ],
      listed: 2,
      what: "two computers of the same name",
    },
    {
      // One that says no hardware could be either's earlier install. Awake,
      // it would be the first of each computer it is taken for.
      devices: [
        { name: "MacBook" },
        { hardware: "hw-1", name: "MacBook" },
        { hardware: "hw-2", name: "MacBook" },
      ],
      listed: 2,
      what: "two computers of the same name beside an install that says no hardware",
    },
  ])("lists $what as $listed", async ({ devices, listed }) => {
    for (const [index, file] of devices.entries()) {
      describes(`dev_0THER11${index}`, {
        home: "/Users/mac-user",
        platform: "darwin",
        seenAt: now.toISOString(),
        ...file,
      });
    }
    expect(
      await listWorkspaceDevices({
        device: here,
        devicesDir,
        now: now.getTime(),
      }),
    ).toHaveLength(listed);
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
