import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DeviceIdSchema } from "./device-id";
import {
  DEVICE_MODELS_FILE_NAME,
  isSameModelList,
  type ListedModel,
  readDeviceModels,
  writeDeviceModelsFile,
} from "./device-models-file";

const device = DeviceIdSchema.parse("dev_7Q2M4K9X");

const sonnet: ListedModel = {
  author: "anthropic",
  contextLength: 1_000_000,
  default: true,
  features: ["inputImage", "inputText", "outputText", "tools"],
  id: "claude-sonnet-5-5",
  name: "Claude Sonnet 5.5",
  provider: "anthropic",
  tags: ["recommended"],
};
const gpt: ListedModel = { id: "gpt-6.3", name: "GPT 6.3", provider: "openai" };
const models = [sonnet, gpt];

let devicesDir: string;

beforeEach(() => {
  devicesDir = fs.mkdtempSync(path.join(os.tmpdir(), "devices-"));
});

afterEach(() => {
  fs.rmSync(devicesDir, { force: true, recursive: true });
});

const file = () => path.join(devicesDir, device, DEVICE_MODELS_FILE_NAME);

function place(record: unknown) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(record));
}

describe("a computer's models file", () => {
  it("reads back the list it wrote", async () => {
    await writeDeviceModelsFile({
      device,
      devicesDir,
      models,
      writtenAt: new Date("2026-12-17T18:02:11.000Z"),
    });
    expect(await readDeviceModels({ device, devicesDir })).toEqual(models);
  });

  it("keeps fields a newer build wrote beside the list when it writes", async () => {
    place({ format: 1, models: [], pinned: ["gpt-6.3"] });
    await writeDeviceModelsFile({ device, devicesDir, models });
    expect(JSON.parse(fs.readFileSync(file(), "utf8"))).toMatchObject({
      pinned: ["gpt-6.3"],
    });
  });

  it("reads a file with fields it does not know, on the file and on a model", async () => {
    place({
      format: 1,
      models: [
        { ...sonnet, effort: "high", connection: "work" },
        { id: "no-name", provider: "openai" },
      ],
      writtenAt: "2026-12-17T18:02:11.000Z",
      zone: "eu",
    });
    expect(await readDeviceModels({ device, devicesDir })).toEqual([models[0]]);
  });

  it("keeps a model's name where it cannot read what the picker shows of it", async () => {
    place({
      format: 1,
      models: [{ ...gpt, features: ["inputHologram"], tags: ["new"] }],
    });
    expect(await readDeviceModels({ device, devicesDir })).toEqual([gpt]);
  });

  it.each([
    ["a newer format", { format: 2, models }],
    ["a file from before formats", { models }],
    ["no list", { format: 1 }],
  ])("reads %s as not listed", async (_what, record) => {
    place(record);
    expect(await readDeviceModels({ device, devicesDir })).toBeUndefined();
  });

  it("reads no file as not listed", async () => {
    expect(await readDeviceModels({ device, devicesDir })).toBeUndefined();
  });
});

describe("isSameModelList", () => {
  it.each([
    [models, models.map((model) => ({ ...model })), true],
    [models, [{ ...sonnet, default: undefined }, gpt], false],
    [models, [gpt, sonnet], false],
  ])("%#", (a, b, same) => {
    expect(isSameModelList(a, b)).toBe(same);
  });
});
