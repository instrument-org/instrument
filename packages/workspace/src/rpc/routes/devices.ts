import { eventIterator } from "@orpc/server";
import { z } from "zod";

import { runningDevicesFolder } from "../../lib/local-records/held-copies";
import { DEVICE_FILE_NAME } from "../../lib/records/device-file";
import { DEVICE_MODELS_FILE_NAME } from "../../lib/records/device-models-file";
import { DEVICE_STATUS_FILE_NAME } from "../../lib/records/device-status-file";
import { listWorkspaceDevices } from "../../lib/records/workspace-devices";
import { watchDevices } from "../../lib/synced-store/watch-devices";
import { base } from "../base";
import { distinct, liveRead } from "../live-read";

const WorkspaceDeviceSchema = z.object({
  device: z.string(),
  form: z.enum(["desktop", "laptop"]).optional(),
  /** The models it lists; absent where it lists none this build can read. */
  models: z
    .array(
      z.object({
        default: z.boolean().optional(),
        id: z.string(),
        name: z.string(),
        provider: z.string(),
      }),
    )
    .optional(),
  name: z.string(),
  platform: z.string(),
  /** Epoch milliseconds. */
  seenAt: z.number().optional(),
  state: z
    .object({
      /** Epoch milliseconds. */
      since: z.number(),
      state: z.enum(["asleep", "awake", "closed"]),
      takesTasks: z.boolean(),
      takesTurns: z.boolean(),
    })
    .optional(),
  thisDevice: z.boolean(),
});

/**
 * How often the list is read again with nothing changed on disk, so a
 * computer that stopped writing its status reads as asleep once it is stale.
 */
const REREAD_EVERY_MS = 60_000;

/** Fires whenever a device's `device.json`, `status.json` or `models.json` changes, and once a minute, until `signal`. */
async function* deviceChanges(
  devicesDir: string,
  signal: AbortSignal | undefined,
): AsyncGenerator<void> {
  // In an object, so the loop reads what the listeners set since.
  const heard = { changed: false };
  let wake: (() => void) | undefined;
  const fire = () => {
    heard.changed = true;
    wake?.();
  };
  const stopWatch = watchDevices({
    devicesDir,
    isOurs: (name) =>
      name === DEVICE_FILE_NAME ||
      name === DEVICE_STATUS_FILE_NAME ||
      name === DEVICE_MODELS_FILE_NAME,
    onChange: fire,
    // A watch that fails leaves the timer to catch up.
    onError: () => undefined,
    persistent: false,
    platform: process.platform,
  });
  const timer = setInterval(fire, REREAD_EVERY_MS);
  timer.unref();
  const aborted = () => wake?.();
  signal?.addEventListener("abort", aborted);
  try {
    while (!signal?.aborted) {
      if (heard.changed) {
        heard.changed = false;
        yield;
        continue;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
      wake = undefined;
    }
  } finally {
    stopWatch();
    clearInterval(timer);
    signal?.removeEventListener("abort", aborted);
  }
}

/**
 * Every device using the workspace, this one first, with whether each
 * computer is awake, asleep or closed and the models it lists, for Settings
 * › Computers.
 */
const live = base
  .output(eventIterator(WorkspaceDeviceSchema.array()))
  .handler(async function* ({ context, signal }) {
    const { devicesDir } = runningDevicesFolder();
    const device = context.workspaceConfig.deviceId;
    yield* distinct(
      liveRead({
        changes: [deviceChanges(devicesDir, signal)],
        read: async () =>
          (await listWorkspaceDevices({ device, devicesDir })).map((each) => ({
            device: each.device,
            ...(each.form === undefined ? {} : { form: each.form }),
            ...(each.models === undefined ? {} : { models: each.models }),
            name: each.name,
            platform: each.platform,
            ...(each.seenAt === undefined
              ? {}
              : { seenAt: each.seenAt.getTime() }),
            ...(each.state === undefined
              ? {}
              : {
                  state: {
                    since: each.state.since.getTime(),
                    state: each.state.state,
                    takesTasks: each.state.takesTasks,
                    takesTurns: each.state.takesTurns,
                  },
                }),
            thisDevice: each.thisDevice,
          })),
      }),
    );
  });

export const devices = { live };
