import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { chooseLaunchDeviceId, deviceHeldIn } from "./launch-device-id";
import { MACHINE_STATE_FILE_NAME } from "./workspaces";

/**
 * The device id a process with no store of its own reads and keeps in
 * `machine-state.json`, the file the desktop app keeps it in.
 */

let userDataDir: string;

beforeEach(() => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "launch-device-id-"));
});

afterEach(() => {
  fs.rmSync(userDataDir, { force: true, recursive: true });
});

const machineState = () => path.join(userDataDir, MACHINE_STATE_FILE_NAME);

const launchOn = (machineId: string) =>
  chooseLaunchDeviceId({
    held: deviceHeldIn(userDataDir),
    holder: () => null,
    log: () => undefined,
    machineDir: path.join(userDataDir, "machine", "default"),
    readId: () => Promise.resolve({ id: machineId, kind: "read" }),
  });

it("keeps a new id beside the rest of the app's file, and the same id on the same hardware", async () => {
  fs.writeFileSync(
    machineState(),
    JSON.stringify({ lastLaunchedVersion: "3.1.7" }),
  );

  const first = await launchOn("MAC-1");

  expect(JSON.parse(fs.readFileSync(machineState(), "utf8"))).toEqual({
    deviceId: first,
    hardwareId: expect.any(String),
    lastLaunchedVersion: "3.1.7",
  });
  await expect(launchOn("MAC-1")).resolves.toBe(first);
  await expect(launchOn("MAC-2")).resolves.not.toBe(first);
});

it("refuses to write over a file it cannot read", async () => {
  fs.writeFileSync(machineState(), "{ not json");

  await expect(launchOn("MAC-1")).rejects.toThrow();
  expect(fs.readFileSync(machineState(), "utf8")).toBe("{ not json");
});
