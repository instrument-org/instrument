import path from "node:path";

import {
  type JsonRecord,
  readJsonRecord,
  updateJsonRecord,
} from "../json-record-file";
import { isRecord } from "../is-record";
import { type DeviceId } from "./device-id";

/**
 * The models a computer can run, in `.instrument/devices/<device>/models.json`
 * beside its `status.json`, written by that computer alone, whole, when its
 * list changes, for the other devices using the workspace to read
 * (`workspace.devices.live`). A listing: nothing happens when it arrives or
 * changes.
 *
 * Names and ids only. A model is named by its provider's kind and its
 * canonical id, which the computer running it matches to a sign-in of its
 * own: no keys, no account details, and no connection id, which is made per
 * computer.
 */
export const DEVICE_MODELS_FILE_NAME = "models.json";

/**
 * The file's shape. A reader refuses any other, so a later shape that an
 * older build would misread takes a new number, and a field added to this
 * one does not.
 */
const DEVICE_MODELS_FORMAT = 1;

/** One model a computer lists. */
export type ListedModel = {
  /** Whether it is the model that computer starts a new chat on. */
  default?: boolean;
  /** Its canonical id. */
  id: string;
  name: string;
  /** The kind of provider it runs through (`anthropic`, `openai`). */
  provider: string;
};

/** The file's contents for a list written at `writtenAt`. */
function deviceModelsFile(
  models: readonly ListedModel[],
  writtenAt: Date,
): JsonRecord {
  return {
    format: DEVICE_MODELS_FORMAT,
    writtenAt: writtenAt.toISOString(),
    models: models.map((model) => ({
      provider: model.provider,
      id: model.id,
      name: model.name,
      ...(model.default === true ? { default: true } : {}),
    })),
  };
}

/** Whether two lists would write the same file but for `writtenAt`. */
export function isSameModelList(
  a: readonly ListedModel[],
  b: readonly ListedModel[],
): boolean {
  return (
    JSON.stringify(deviceModelsFile(a, new Date(0))) ===
    JSON.stringify(deviceModelsFile(b, new Date(0)))
  );
}

function modelsFilePath(devicesDir: string, device: DeviceId): string {
  return path.join(devicesDir, device, DEVICE_MODELS_FILE_NAME);
}

/**
 * The models a computer's file lists, or none when there is no file (a build
 * from before it), it cannot be read, or it is a format this build does not
 * know. Fields this build does not know, on the file or on a model, are
 * passed over, and a model missing one it needs is left out.
 */
export async function readDeviceModels({
  device,
  devicesDir,
}: {
  device: DeviceId;
  devicesDir: string;
}): Promise<ListedModel[] | undefined> {
  const read = await readJsonRecord(modelsFilePath(devicesDir, device));
  if (
    read.kind !== "read" ||
    read.record.format !== DEVICE_MODELS_FORMAT ||
    !Array.isArray(read.record.models)
  ) {
    return undefined;
  }
  return read.record.models.flatMap((model: unknown): ListedModel[] => {
    if (
      !isRecord(model) ||
      typeof model.provider !== "string" ||
      typeof model.id !== "string" ||
      typeof model.name !== "string"
    ) {
      return [];
    }
    return [
      {
        ...(model.default === true ? { default: true } : {}),
        id: model.id,
        name: model.name,
        provider: model.provider,
      },
    ];
  });
}

/**
 * Writes this device's models file, keeping the fields a newer build wrote
 * beside the list (`json-record-file.ts`).
 */
export function writeDeviceModelsFile({
  device,
  devicesDir,
  models,
  writtenAt = new Date(),
}: {
  device: DeviceId;
  /** The workspace's devices folder (`workspaceLayout(…).devicesDir`). */
  devicesDir: string;
  models: readonly ListedModel[];
  writtenAt?: Date;
}): Promise<JsonRecord> {
  return updateJsonRecord(modelsFilePath(devicesDir, device), () =>
    deviceModelsFile(models, writtenAt),
  );
}
