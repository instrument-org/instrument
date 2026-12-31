import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  findComputer,
  listComputers,
  otherDeviceUsesWorkspace,
  runsSchedules,
} from "./computers";
import { DeviceIdSchema } from "./records/device-id";

const HERE = DeviceIdSchema.parse("dev_AAAAAAAA");
const STUDIO = DeviceIdSchema.parse("dev_BBBBBBBB");
const PHONE = DeviceIdSchema.parse("dev_CCCCCCCC");
const OLD = DeviceIdSchema.parse("dev_DDDDDDDD");
const NOW = new Date("2026-12-15T15:00:00Z");

let devicesDir = "";

async function device(
  id: string,
  file: object,
  status?: object,
): Promise<void> {
  await fs.mkdir(path.join(devicesDir, id), { recursive: true });
  await fs.writeFile(
    path.join(devicesDir, id, "device.json"),
    JSON.stringify(file),
  );
  if (status) {
    await fs.writeFile(
      path.join(devicesDir, id, "status.json"),
      JSON.stringify({ format: 1, ...status }),
    );
  }
}

beforeEach(async () => {
  devicesDir = await fs.mkdtemp(path.join(os.tmpdir(), "computers-"));
  await device(HERE, {
    form: "laptop",
    name: "MacBook",
    platform: "darwin",
    seenAt: "2026-12-14T00:00:00Z",
  });
  await device(PHONE, { name: "iPhone", platform: "ios" });
  await device(
    OLD,
    { name: "Old PC", platform: "win32", seenAt: "2026-10-01T00:00:00Z" },
    {
      since: "2026-10-01T00:00:00Z",
      state: "closed",
      writtenAt: "2026-10-01T00:00:00Z",
    },
  );
});

afterEach(async () => {
  await fs.rm(devicesDir, { force: true, recursive: true });
});

describe("listComputers", () => {
  it("lists this computer first and the others in use, leaving out phones", async () => {
    await device(
      STUDIO,
      { name: "Studio", platform: "darwin", seenAt: "2026-12-14T00:00:00Z" },
      {
        since: "2026-12-15T09:00:00Z",
        state: "awake",
        takesTasks: true,
        writtenAt: "2026-12-15T14:58:00Z",
      },
    );
    const computers = await listComputers({
      devicesDir,
      now: NOW,
      thisDevice: HERE,
    });
    expect(
      computers.map(({ name, here, state, takesTasks, form }) => ({
        form,
        here,
        name,
        state: state.kind,
        takesTasks,
      })),
    ).toEqual([
      {
        form: "laptop",
        here: true,
        name: "MacBook",
        state: "awake",
        takesTasks: false,
      },
      {
        form: undefined,
        here: false,
        name: "Studio",
        state: "awake",
        takesTasks: true,
      },
    ]);
  });
});

describe("runsSchedules", () => {
  it.each([
    ["3.2.0-alpha.0", true],
    ["3.10.0", true],
    ["4.0.0", true],
    ["3.1.9", false],
    ["2.9.0", false],
    [undefined, false],
  ])("says of an app of version %s: %s", (app, runs) => {
    expect(runsSchedules(app)).toBe(runs);
  });
});

describe("findComputer", () => {
  it("takes a name in any case or a device id, and asks for the id when names collide", async () => {
    await device(STUDIO, {
      name: "Studio",
      platform: "darwin",
      seenAt: "2026-12-14T00:00:00Z",
    });
    const computers = await listComputers({
      devicesDir,
      now: NOW,
      thisDevice: HERE,
    });
    expect(findComputer(computers, "studio")).toMatchObject({
      computer: { device: STUDIO },
    });
    expect(findComputer(computers, STUDIO)).toMatchObject({
      computer: { device: STUDIO },
    });
    expect(
      findComputer([...computers, { ...computers[1]!, device: OLD }], "Studio"),
    ).toMatchObject({ error: expect.stringContaining("by its id") });
  });
});

describe("otherDeviceUsesWorkspace", () => {
  it("says no while this computer is alone, and yes from the first other device on", async () => {
    await fs.rm(path.join(devicesDir, PHONE), { recursive: true });
    await fs.rm(path.join(devicesDir, OLD), { recursive: true });
    const options = { devicesDir, thisDevice: HERE };
    expect(await otherDeviceUsesWorkspace(options)).toBe(false);

    await device(STUDIO, {
      name: "Studio",
      platform: "darwin",
      seenAt: new Date().toISOString(),
    });
    expect(await otherDeviceUsesWorkspace(options)).toBe(true);

    await fs.rm(path.join(devicesDir, STUDIO), { recursive: true });
    expect(await otherDeviceUsesWorkspace(options)).toBe(true);
  });
});
