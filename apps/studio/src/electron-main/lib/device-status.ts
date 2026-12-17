import {
  DEVICE_STATUS_HEARTBEAT_MS,
  type DeviceId,
  type DeviceStatus,
  isSameDeviceStatus,
  readDarkWake,
  runningDevicesFolder,
  whenWorkspaceHasOtherDevice,
  whenWorkspaceHasPhone,
  writeDeviceStatusFile,
  writeDeviceStatusFileSync,
} from "@instrument-org/workspace/electron";
import { app, powerMonitor } from "electron";

import { publisher } from "../rpc/publisher";
import { getWorkspaceFeatures } from "../stores/workspace/preferences";
import { createScopedLogger } from "./electron-logger";

const log = createScopedLogger("deviceStatus");

/** Whether this computer runs tasks other computers ask of it. */
const takesTasks = () => getWorkspaceFeatures().other_computers === true;

let closeStatus: (() => void) | undefined;

/**
 * Keeps this computer's `status.json` in the workspace current
 * (`records/device-status-file.ts`), written in the local copy, which the
 * copier sends, for as long as the app runs: written
 * awake at launch and on every heartbeat, and again whenever the system
 * sleeps or wakes, the screen locks or unlocks, or the power source changes.
 * A write that would change nothing but `writtenAt` is skipped, except on the
 * heartbeat, which is how a reader tells a running app from one that slept
 * before it could say so.
 *
 * The turn count and whether this is a dark wake are read again on the
 * heartbeat, at a wake, and with every write that is not going to sleep; a
 * turn starting or ending writes nothing of its own.
 *
 * Says it takes tasks other computers ask of it while the `other_computers`
 * flag is on, written again as the flag changes.
 *
 * Only another device reads the file: a phone, or a second computer while
 * this one's flag is on. So nothing is written, the quit's write included,
 * until a phone uses the workspace (`whenWorkspaceHasPhone`) or, with the
 * flag on, a second computer does (`whenWorkspaceHasOtherDevice`), and the
 * file is written at once when one first does. Turning the flag off writes
 * the file once more, saying it takes no tasks, before writes stop.
 */
export function startDeviceStatus({
  countBusy,
  deviceId,
}: {
  /** Turns running now, tasks included. */
  countBusy: () => Promise<number>;
  deviceId: DeviceId;
}): void {
  const { devicesDir } = runningDevicesFolder();
  let status: DeviceStatus = {
    app: app.getVersion(),
    busy: 0,
    locked: powerMonitor.getSystemIdleState(1) === "locked",
    power: powerMonitor.isOnBatteryPower() ? "battery" : "plugged-in",
    since: new Date(),
    state: "awake",
    takesTasks: takesTasks(),
  };
  let written: DeviceStatus | undefined;
  // The file as the last write left it, which the quit's write goes over.
  let writtenFile: Awaited<ReturnType<typeof writeDeviceStatusFile>> = {};
  // One write at a time, so a slow read for one cannot land after the next.
  let queue = Promise.resolve();
  let hasPhone = false;
  let hasOtherDevice = false;
  const isRead = () => hasPhone || (hasOtherDevice && takesTasks());
  const stopLookingForDevice = new AbortController();

  const update = (
    reason: string,
    change: Partial<DeviceStatus>,
    { always = false, reread = true } = {},
  ) => {
    queue = queue.then(async () => {
      const next: DeviceStatus = {
        ...status,
        ...change,
        power: powerMonitor.isOnBatteryPower() ? "battery" : "plugged-in",
        takesTasks: takesTasks(),
      };
      if (change.state !== undefined && change.state !== status.state) {
        next.since = new Date();
      }
      if (!isRead() && written?.takesTasks !== true) {
        status = next;
        return;
      }
      if (reread) {
        const [busy, darkWake] = await Promise.all([
          countBusy().catch(() => status.busy),
          readDarkWake(),
        ]);
        next.busy = busy;
        next.darkWake = darkWake;
      }
      status = next;
      if (!always && written && isSameDeviceStatus(written, next)) {
        return;
      }
      try {
        writtenFile = await writeDeviceStatusFile({
          device: deviceId,
          devicesDir,
          status,
        });
        written = next;
      } catch (error) {
        log.warn(`Could not write the device status (${reason})`, error);
      }
    });
  };

  void whenWorkspaceHasPhone({
    devicesDir,
    signal: stopLookingForDevice.signal,
  }).then((found) => {
    if (found) {
      hasPhone = true;
      update("phone", {}, { always: true });
    }
  });

  // Looked for only once the flag is on, since only then is it read.
  let lookingForDevice = false;
  const lookForDevice = () => {
    if (lookingForDevice || !takesTasks()) {
      return;
    }
    lookingForDevice = true;
    void whenWorkspaceHasOtherDevice({
      device: deviceId,
      devicesDir,
      signal: stopLookingForDevice.signal,
    }).then((found) => {
      if (found) {
        hasOtherDevice = true;
        update("other device", {}, { always: true });
      }
    });
  };
  lookForDevice();

  const stopHearingPreferences = publisher.subscribe(
    "preferences.updated",
    () => {
      if (takesTasks() !== status.takesTasks) {
        lookForDevice();
        update("other_computers flag", {}, { reread: false });
      }
    },
  );

  const heartbeat = setInterval(() => {
    update(
      "heartbeat",
      { locked: powerMonitor.getSystemIdleState(1) === "locked" },
      { always: true },
    );
  }, DEVICE_STATUS_HEARTBEAT_MS);
  heartbeat.unref();

  // Best effort: the system may sleep before the write reaches the sync
  // engine, or before it is made at all, so nothing is read first.
  powerMonitor.on("suspend", () => {
    update("suspend", { state: "asleep" }, { reread: false });
  });
  powerMonitor.on("resume", () => {
    update("resume", {
      locked: powerMonitor.getSystemIdleState(1) === "locked",
      state: "awake",
    });
  });
  powerMonitor.on("lock-screen", () => {
    update("lock-screen", { locked: true });
  });
  powerMonitor.on("unlock-screen", () => {
    update("unlock-screen", { locked: false });
  });
  powerMonitor.on("on-ac", () => {
    update("on-ac", {});
  });
  powerMonitor.on("on-battery", () => {
    update("on-battery", {});
  });

  closeStatus = () => {
    clearInterval(heartbeat);
    stopLookingForDevice.abort();
    stopHearingPreferences();
    if (!isRead()) {
      return;
    }
    const closed: DeviceStatus = {
      ...status,
      busy: 0,
      since: new Date(),
      state: "closed",
    };
    try {
      writeDeviceStatusFileSync({
        device: deviceId,
        devicesDir,
        status: closed,
        written: writtenFile,
      });
      // The copier may be gone by now; the next launch sends the file.
    } catch (error) {
      log.warn("Could not write the device status (quit)", error);
    }
  };
}

/**
 * Writes this computer's status as closed, synchronously, for the last step
 * of a quit before `app.exit`. Does nothing before the status has started.
 */
export function writeDeviceStatusClosed(): void {
  closeStatus?.();
  closeStatus = undefined;
}
