import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import {
  DEVICE_CONNECTIONS_FILE_NAME,
  type ListedConnection,
  readDeviceConnections,
  writeDeviceConnectionsFile,
} from "./device-connections-file";
import { DeviceIdSchema } from "./device-id";

const device = DeviceIdSchema.parse("dev_7Q2M4K9X");

const home: ListedConnection = {
  account: "5f0c2d9be1a74c36",
  default: true,
  id: "claude-account",
  name: "sam@example.com",
  provider: "claude-account",
  usage: {
    readAt: "2026-12-17T18:02:11.000Z",
    windows: [
      { label: "5-hour", resetsAt: "2026-12-17T20:00:00.000Z", used: 88 },
      { label: "Weekly", used: 41 },
    ],
  },
};
const work: ListedConnection = {
  id: "claude-account-2",
  name: "sam@work.example",
  provider: "claude-account",
  signedOut: true,
};

let devicesDir: string;
beforeEach(() => {
  devicesDir = fs.mkdtempSync(path.join(os.tmpdir(), "devices-"));
});
afterEach(() => {
  fs.rmSync(devicesDir, { force: true, recursive: true });
});

const file = () => path.join(devicesDir, device, DEVICE_CONNECTIONS_FILE_NAME);

function place(record: unknown) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(record));
}

it("reads back the connections it wrote", async () => {
  await writeDeviceConnectionsFile({
    connections: [home, work],
    device,
    devicesDir,
  });
  expect(await readDeviceConnections({ device, devicesDir })).toEqual([
    home,
    work,
  ]);
});

it("writes only the fields it lists, whatever else a connection holds", async () => {
  const withKey = { ...work, apiKey: "sk-secret", baseURL: "https://key@host" };
  await writeDeviceConnectionsFile({
    connections: [withKey],
    device,
    devicesDir,
  });
  expect(JSON.parse(fs.readFileSync(file(), "utf8"))).toMatchObject({
    connections: [work],
  });
  expect(fs.readFileSync(file(), "utf8")).not.toMatch(/secret|key@host/);
});

it("passes over what a newer build adds, and usage it can't read", async () => {
  place({
    connections: [
      { ...home, color: "red", usage: { left: "some" } },
      { id: "no-name", provider: "openai" },
    ],
    format: 1,
  });
  const { usage: _usage, ...unread } = home;
  expect(await readDeviceConnections({ device, devicesDir })).toEqual([unread]);
});

it.each([
  ["a newer format", { connections: [home], format: 2 }],
  ["no list", { format: 1 }],
])("reads %s as not listed", async (_what, record) => {
  place(record);
  expect(await readDeviceConnections({ device, devicesDir })).toBeUndefined();
});
