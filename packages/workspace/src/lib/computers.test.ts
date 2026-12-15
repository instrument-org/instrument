import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { findComputer, listComputers } from "./computers";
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
  await device(HERE, { name: "MacBook", platform: "darwin", form: "laptop" });
  await device(PHONE, { name: "iPhone", platform: "ios" });
  await device(
    OLD,
    { name: "Old PC", platform: "win32", seenAt: "2026-10-01T00:00:00Z" },
    { state: "closed", writtenAt: "2026-10-01T00:00:00Z" },
  );
});

afterEach(async () => {
  await fs.rm(devicesDir, { force: true, recursive: true });
});

describe("listComputers", () => {
  it("lists this computer first and the others in use, leaving out phones", async () => {
    await device(
      STUDIO,
      { name: "Studio", platform: "darwin" },
      { state: "awake", takesTasks: true, writtenAt: "2026-12-15T14:58:00Z" },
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

  it("reads an awake computer that has gone quiet as asleep since it last wrote", async () => {
    await device(
      STUDIO,
      { name: "Studio", platform: "darwin" },
      { state: "awake", writtenAt: "2026-12-15T14:30:00Z" },
    );
    const [, studio] = await listComputers({
      devicesDir,
      now: NOW,
      thisDevice: HERE,
    });
    expect(studio?.state).toEqual({
      kind: "asleep",
      since: new Date("2026-12-15T14:30:00Z"),
    });
  });
});

describe("findComputer", () => {
  it("takes a name in any case or a device id, and asks for the id when names collide", async () => {
    await device(STUDIO, { name: "Studio", platform: "darwin" });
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
