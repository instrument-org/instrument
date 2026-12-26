import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DEVICE_FILE_NAME } from "./device-file";
import { IN_USE_FILE_NAME, isPhoneInUse } from "./in-use-file";

const NOW = Date.parse("2026-11-12T18:00:00.000Z");
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const IPAD = "dev_7Q2M4K9X";
const IPHONE = "dev_3H8N5T2W";

let devicesDir: string;

beforeEach(() => {
  devicesDir = fs.mkdtempSync(path.join(os.tmpdir(), "devices-"));
});
afterEach(() => {
  fs.rmSync(devicesDir, { force: true, recursive: true });
});

function phone(
  device: string,
  inUse: boolean,
  age: number,
  { format = 1, platform = "ios" } = {},
) {
  const dir = path.join(devicesDir, device);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, DEVICE_FILE_NAME),
    JSON.stringify({ name: device, platform }),
  );
  fs.writeFileSync(
    path.join(dir, IN_USE_FILE_NAME),
    JSON.stringify({
      format,
      inUse,
      writtenAt: new Date(NOW - age).toISOString(),
    }),
  );
}

const read = () => isPhoneInUse({ devicesDir, now: NOW });

describe("isPhoneInUse", () => {
  it("counts an iPad open beside a phone put away", async () => {
    phone(IPHONE, false, DAY);
    phone(IPAD, true, MINUTE);
    expect(await read()).toBe(true);
  });

  it("does not count one that says it was left", async () => {
    phone(IPHONE, false, DAY);
    phone(IPAD, false, MINUTE);
    expect(await read()).toBe(false);
  });

  it("stops counting one that went quiet without saying it was left", async () => {
    phone(IPHONE, false, DAY);
    phone(IPAD, true, 4 * MINUTE);
    expect(await read()).toBe(false);
  });

  it("does not count the only one there is", async () => {
    phone(IPHONE, true, MINUTE);
    expect(await read()).toBe(false);
  });

  it("does not take an install long unused as another to tell", async () => {
    phone(IPHONE, true, MINUTE);
    phone(IPAD, false, 31 * DAY);
    expect(await read()).toBe(false);
  });

  it("passes over a file of a format it does not know", async () => {
    phone(IPHONE, false, DAY);
    phone(IPAD, true, MINUTE, { format: 2 });
    expect(await read()).toBe(false);
  });
});
