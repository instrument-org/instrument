import { publisher } from "../../rpc/publisher";
import { type DeviceId } from "../../schemas/device-id";
import {
  isSameModelList,
  readDeviceModels,
  writeDeviceModelsFile,
} from "../records/device-models-file";
import { effectiveDefaultModelURI } from "./default-model";
import { keepDeviceListing } from "./device-listing";
import { listedModelsOf } from "./listed-models";
import { type ModelAccess } from "./model-access";

/**
 * Keeps this computer's `models.json` in the workspace current
 * (`records/device-models-file.ts`, `keepDeviceListing`). The
 * `other_computers` flag does not gate it: the file is a listing, and
 * nothing happens because it arrives.
 *
 * Written from the lists this computer caches for its own model picker,
 * whenever a list is written there, a connection changes or the default
 * does.
 */
export function startDeviceModels(
  access: ModelAccess,
  {
    deviceId,
    devicesDir,
    settleMs,
  }: {
    deviceId: DeviceId;
    /** The local copy's devices folder (`runningDevicesFolder`). */
    devicesDir: string;
    settleMs?: number;
  },
): void {
  const update = keepDeviceListing({
    deviceId,
    devicesDir,
    isSame: isSameModelList,
    list: async () => {
      const { configs, models } = cachedModels(access);
      // Connections whose lists are not cached yet would read as none: the
      // first list written to the cache comes back here.
      if (configs.length > 0 && models.length === 0) {
        return undefined;
      }
      return listedModelsOf(
        models,
        await effectiveDefaultModelURI(access).catch(() => undefined),
      );
    },
    read: () => readDeviceModels({ device: deviceId, devicesDir }),
    settleMs,
    what: "the models this computer lists",
    write: (models) =>
      writeDeviceModelsFile({ device: deviceId, devicesDir, models }),
  });
  publisher.subscribe("models.listed", () => {
    update("models");
  });
  publisher.subscribe("models.changed", () => {
    update("connections");
  });
  publisher.subscribe("defaultModel.changed", () => {
    update("default model");
  });
}

/** The connections a message can go through here, and the models last listed on them. */
export function cachedModels(access: ModelAccess) {
  const unavailable = access.modelRoutes?.unavailable() ?? new Set();
  const configs = access
    .getAIProviderConfigs()
    .filter(({ id }) => !unavailable.has(id));
  return {
    configs,
    models: configs.flatMap(
      ({ cacheIdentifier }) => access.modelCache.read(cacheIdentifier) ?? [],
    ),
  };
}
