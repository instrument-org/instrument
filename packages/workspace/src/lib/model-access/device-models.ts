import { publisher } from "../../rpc/publisher";
import { type DeviceId } from "../../schemas/device-id";
import { whenWorkspaceHasOtherDevice } from "../records/device-file";
import {
  isSameModelList,
  type ListedModel,
  readDeviceModels,
  writeDeviceModelsFile,
} from "../records/device-models-file";
import { effectiveDefaultModelURI } from "./default-model";
import { listedModelsOf } from "./listed-models";
import { type ModelAccess } from "./model-access";

/** How long a change waits for the next before the file is written. */
const SETTLE_MS = 5000;

/**
 * Keeps this computer's `models.json` in the workspace current
 * (`records/device-models-file.ts`), written in the local copy, which the
 * copier sends, once another device uses the workspace
 * (`whenWorkspaceHasOtherDevice`), since only another device reads it. The
 * `other_computers` flag does not gate it: the file is a listing, and
 * nothing happens because it arrives.
 *
 * Written from the lists this computer caches for its own model picker,
 * whenever a list is written there, a connection changes or the default
 * does, and only when the models it lists differ from the file's. Each
 * change waits `settleMs` for the ones behind it, since a launch changes
 * the connections, the lists and the default within moments of each other,
 * and each write sends the file to the sync engine again.
 */
export function startDeviceModels(
  access: ModelAccess,
  {
    deviceId,
    devicesDir,
    settleMs = SETTLE_MS,
  }: {
    deviceId: DeviceId;
    /** The local copy's devices folder (`runningDevicesFolder`). */
    devicesDir: string;
    settleMs?: number;
  },
): void {
  let isRead = false;
  let written: ListedModel[] | undefined;
  // One write at a time, so a slow read for one cannot land after the next.
  let queue = Promise.resolve();
  let settling: NodeJS.Timeout | undefined;

  const update = (reason: string) => {
    clearTimeout(settling);
    if (!isRead) {
      return;
    }
    settling = setTimeout(() => {
      write(reason);
    }, settleMs);
    settling.unref();
  };

  const write = (reason: string) => {
    queue = queue.then(async () => {
      const unavailable = access.modelRoutes?.unavailable() ?? new Set();
      const configs = access
        .getAIProviderConfigs()
        .filter(({ id }) => !unavailable.has(id));
      const cached = configs.flatMap(
        ({ cacheIdentifier }) => access.modelCache.read(cacheIdentifier) ?? [],
      );
      // Connections whose lists are not cached yet would read as none: the
      // first list written to the cache comes back here.
      if (configs.length > 0 && cached.length === 0) {
        return;
      }
      const models = listedModelsOf(
        cached,
        await effectiveDefaultModelURI(access).catch(() => undefined),
      );
      written ??= await readDeviceModels({ device: deviceId, devicesDir });
      if (written && isSameModelList(written, models)) {
        return;
      }
      try {
        await writeDeviceModelsFile({ device: deviceId, devicesDir, models });
        written = models;
      } catch (error) {
        console.warn(
          `Could not write the models this computer lists (${reason})`,
          error,
        );
      }
    });
  };

  void whenWorkspaceHasOtherDevice({ device: deviceId, devicesDir }).then(
    (found) => {
      if (found) {
        isRead = true;
        update("other device");
      }
    },
  );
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
