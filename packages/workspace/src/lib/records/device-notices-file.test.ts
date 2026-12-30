import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { DEVICE_FILE_NAME } from "./device-file";
import { DeviceIdSchema } from "./device-id";
import {
  DEVICE_NOTICES_FILE_NAME,
  dropOldDeviceNotices,
  NOTICE_FRESH_MS,
  noticesFromOtherDevices,
  writeDeviceNotice,
} from "./device-notices-file";

const here = DeviceIdSchema.parse("dev_7Q2M4K9X");
const desk = DeviceIdSchema.parse("dev_0THERC0M");
const at = Date.parse("2026-12-15T12:00:00.000Z");

let devicesDir: string;

beforeEach(() => {
  devicesDir = fs.mkdtempSync(path.join(os.tmpdir(), "devices-"));
  for (const device of [here, desk]) {
    fs.mkdirSync(path.join(devicesDir, device));
    fs.writeFileSync(
      path.join(devicesDir, device, DEVICE_FILE_NAME),
      JSON.stringify({
        name: device,
        platform: "darwin",
        seenAt: new Date(at).toISOString(),
      }),
    );
  }
});

afterEach(() => {
  fs.rmSync(devicesDir, { force: true, recursive: true });
});

const file = () => path.join(devicesDir, desk, DEVICE_NOTICES_FILE_NAME);
const notice = (chat: string, writtenAt: number) => ({
  at: writtenAt,
  body: "No rain today.",
  chat: ChatIdSchema.parse(chat),
  kind: "done" as const,
  title: chat,
});
const heardBy = async (device: typeof here, now: number) =>
  (await noticesFromOtherDevices({ device, devicesDir, now })).map(
    ({ chat, device: from }) => ({ chat, from }),
  );

it("gives another computer a notice while it is fresh, and never its writer", async () => {
  await writeDeviceNotice({
    device: desk,
    devicesDir,
    notice: notice("a", at),
  });

  expect(await heardBy(here, at + 1000)).toEqual([{ chat: "a", from: desk }]);
  expect(await heardBy(desk, at + 1000)).toEqual([]);
  expect(await heardBy(here, at + NOTICE_FRESH_MS)).toEqual([]);
});

it("keeps no old notice's words in the file", async () => {
  await writeDeviceNotice({
    device: desk,
    devicesDir,
    notice: notice("a", at),
  });
  await writeDeviceNotice({
    device: desk,
    devicesDir,
    notice: notice("b", at + NOTICE_FRESH_MS),
  });
  expect(fs.readFileSync(file(), "utf8")).not.toContain('"a"');

  await dropOldDeviceNotices({
    device: desk,
    devicesDir,
    now: at + 2 * NOTICE_FRESH_MS,
  });
  expect(JSON.parse(fs.readFileSync(file(), "utf8"))).toMatchObject({
    notices: [],
  });
});

it("reads the notices it can beside one it cannot", async () => {
  await writeDeviceNotice({
    device: desk,
    devicesDir,
    notice: notice("a", at),
  });
  const written = JSON.parse(fs.readFileSync(file(), "utf8")) as {
    notices: object[];
  }; // the file this test just wrote
  fs.writeFileSync(
    file(),
    JSON.stringify({
      ...written,
      notices: [{ kind: "from-a-newer-build" }, ...written.notices],
    }),
  );
  expect(await heardBy(here, at)).toEqual([{ chat: "a", from: desk }]);
});
