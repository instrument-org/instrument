import { AIGatewayModel } from "@instrument-org/ai-gateway/client";
import path from "node:path";
import { z } from "zod";

import {
  type JsonRecord,
  readJsonRecord,
  updateJsonRecord,
} from "../json-record-file";
import { type DeviceId } from "./device-id";

/**
 * The models a computer can run, in `.instrument/devices/<device>/models.json`
 * beside its `status.json`, written by that computer alone, whole, when its
 * list changes, for the other devices using the workspace to read
 * (`workspace.devices.live`). A listing: nothing happens when it arrives or
 * changes.
 *
 * Each model is named by its provider's kind and its canonical id, which
 * the computer running it matches to a sign-in of its own, with what the
 * model picker shows of it (its tags, levels, details card) so another
 * computer's list reads as this one's does, and the ids of the connections
 * that list it, which that computer's `connections.json` describes. No keys,
 * and nothing else of an account.
 */
export const DEVICE_MODELS_FILE_NAME = "models.json";

/**
 * The file's shape. A reader refuses any other, so a later shape that an
 * older build would misread takes a new number, and a field added to this
 * one does not.
 */
const DEVICE_MODELS_FORMAT = 1;

/**
 * What the model picker shows of a model, out of the gateway's own, leaving
 * out what names a connection on the computer that lists it (`params`,
 * `uri`, `providerName`) and what only that account says (`restricted`).
 */
const PickerFieldsSchema = AIGatewayModel.Schema.pick({
  aboutUrl: true,
  author: true,
  autoCompactTokenLimit: true,
  choices: true,
  contextLength: true,
  description: true,
  details: true,
  family: true,
  fast: true,
  features: true,
  maker: true,
  note: true,
  offeredEfforts: true,
  pricing: true,
  providerId: true,
  reasoning: true,
  releasedAt: true,
  replacedBy: true,
  sourceModelId: true,
  tags: true,
}).partial();

const NamedModelSchema = z.object({
  /** The connections there that list it, by their ids in that computer's `connections.json`; absent from a build from before that file. */
  connections: z.array(z.string()).optional().catch(undefined),
  /** Whether it is the model that computer starts a new chat on. */
  default: z.boolean().optional(),
  /** Its canonical id. */
  id: z.string(),
  name: z.string(),
  /** The kind of provider it runs through (`anthropic`, `openai`). */
  provider: z.string(),
});

export const ListedModelSchema = PickerFieldsSchema.extend(
  NamedModelSchema.shape,
);

/** One model a computer lists. */
export type ListedModel = z.output<typeof ListedModelSchema>;

/** The file's contents for a list written at `writtenAt`. */
function deviceModelsFile(
  models: readonly ListedModel[],
  writtenAt: Date,
): JsonRecord {
  return {
    format: DEVICE_MODELS_FORMAT,
    writtenAt: writtenAt.toISOString(),
    models: models.map(
      ({ default: isDefault, id, name, provider, ...rest }) => ({
        provider,
        id,
        name,
        ...(isDefault === true ? { default: true } : {}),
        ...rest,
      }),
    ),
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
 * passed over, a model whose picker fields it cannot read keeps only its
 * name, and a model missing one it needs is left out.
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
    const whole = ListedModelSchema.safeParse(model);
    if (whole.success) {
      return [withoutDefaultFalse(whole.data)];
    }
    // A picker field this build cannot read costs the model its details,
    // not its place in the list.
    const named = NamedModelSchema.safeParse(model);
    return named.success ? [withoutDefaultFalse(named.data)] : [];
  });
}

/** A model as read, marked default only where its file says so. */
function withoutDefaultFalse({
  default: isDefault,
  ...rest
}: ListedModel): ListedModel {
  return isDefault === true ? { ...rest, default: true } : rest;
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
