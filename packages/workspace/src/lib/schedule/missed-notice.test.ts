import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, onTestFinished } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { type AgentNews, onAgentNews } from "../agent-news";
import { writeDeviceFile } from "../records/device-file";
import { DeviceIdSchema } from "../records/device-id";
import {
  type DeviceStatus,
  writeDeviceStatusFile,
} from "../records/device-status-file";
import { tellOfMissedRun } from "./missed-notice";

const HERE = DeviceIdSchema.parse("dev_MACB00K1");
const IMAC = DeviceIdSchema.parse("dev_1MAC1MAC");
const STUDIO = DeviceIdSchema.parse("dev_AT0P0F1T");
const EIGHT = Date.parse("2026-12-07T08:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

let devicesDir: string;
let nth = 0;

beforeEach(() => {
  devicesDir = fs.mkdtempSync(path.join(os.tmpdir(), "devices-"));
  nth += 1;
});

afterEach(() => {
  fs.rmSync(devicesDir, { force: true, recursive: true });
});

async function computer(
  device: typeof HERE,
  name: string,
  { inUse = false, state }: Pick<DeviceStatus, "inUse" | "state">,
) {
  await writeDeviceFile({
    device,
    devicesDir,
    file: { hardware: name, name, platform: "darwin" },
  });
  await writeDeviceStatusFile({
    device,
    devicesDir,
    status: {
      app: "3.2.0",
      busy: 0,
      inUse,
      locked: false,
      power: "plugged-in",
      since: new Date(),
      state,
      takesTasks: false,
    },
  });
}

/** A chat of the test's own, asked about each time it is called, and what the app was told. */
function asking() {
  const told: AgentNews[] = [];
  onTestFinished(onAgentNews((news) => told.push(news)));
  const chatId = ChatIdSchema.parse(`missed-${nth}`);
  const ask = (first = EIGHT, last = first, deviceId = HERE) =>
    tellOfMissedRun({
      chatId,
      deviceId,
      devicesDir,
      missed: { first, last },
      runsOn: IMAC,
    });
  return { ask, chatId, told };
}

it("tells once for a stretch of missed runs, and again for the next one", async () => {
  await computer(HERE, "MacBook", { inUse: true, state: "awake" });
  await computer(IMAC, "iMac", { state: "closed" });
  const { ask, chatId, told } = asking();

  await ask();
  const news = {
    away: "closed",
    chatId,
    computer: "iMac",
    type: "scheduledRunMissed",
  };
  expect(told).toEqual([news]);
  // The next day's is missed too, and nothing ran between.
  await ask(EIGHT, EIGHT + DAY);
  expect(told).toEqual([news]);
  // It ran, and then missed another.
  await ask(EIGHT + 3 * DAY);
  expect(told).toEqual([news, news]);
});

it.each([
  ["the computer that runs it is awake", "awake", true],
  ["nobody is using this one", "asleep", false],
] as const)("waits while %s", async (_case, state, inUse) => {
  await computer(HERE, "MacBook", { inUse, state: "awake" });
  await computer(IMAC, "iMac", { state });
  const { ask, told } = asking();
  expect(await ask()).toBe("later");
  expect(told).toEqual([]);
});

it("is left to one of two computers in use", async () => {
  await computer(HERE, "MacBook", { inUse: true, state: "awake" });
  await computer(STUDIO, "Studio", { inUse: true, state: "awake" });
  await computer(IMAC, "iMac", { state: "asleep" });
  const { ask, told } = asking();
  expect(await ask()).toBe("later");
  await ask(EIGHT, EIGHT, STUDIO);
  expect(told).toHaveLength(1);
});
