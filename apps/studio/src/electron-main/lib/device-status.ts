import {
  DEVICE_STATUS_HEARTBEAT_MS,
  type DeviceId,
  type DeviceStatus,
  isSameDeviceStatus,
  readDarkWake,
  whenWorkspaceHasOtherDevice,
  whenWorkspaceHasPhone,
  writeDeviceStatusFile,
  writeDeviceStatusFileSync,
} from "@instrument-org/workspace/device";
import { mainDevicesFolder } from "@/electron-main/lib/main-place";
import { app, powerMonitor } from "electron";

import { createScopedLogger } from "./electron-logger";
import { AWAY_AFTER_SECONDS } from "./phone-notices";
import { onHostStarted, onHostStoppedForGood } from "./workspace-host-runs";

const log = createScopedLogger("deviceStatus");

/** How often the app looks whether the person is using the computer, which no event says. */
const IN_USE_LOOK_MS = 30 * 1000;

/** Whether the person is using this computer. */
const isInUse = () =>
  powerMonitor.getSystemIdleState(AWAY_AFTER_SECONDS) === "active";

let closeStatus: (() => void) | undefined;

/** Answers true once a phone or a second computer uses the open workspace. */
export function whenOtherDeviceUsesWorkspace(
  device: DeviceId,
): Promise<boolean> {
  return whenWorkspaceHasOtherDevice({
    device,
    devicesDir: mainDevicesFolder().devicesDir,
  });
}

/** Answers true once a phone has used the open workspace. */
export function whenPhoneUsesWorkspace(): Promise<boolean> {
  return whenWorkspaceHasPhone({
    devicesDir: mainDevicesFolder().devicesDir,
  });
}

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
 * Once chats stop here for good while the app stays open (no run of the
 * workspace's host process follows), it says what a quit does, closed, since
 * nothing answers until the app is restarted: at once, and in every write
 * until a run starts again. `launchedAt` is then when they stopped, so a
 * turn cut off there reads as over on every device, as one a crash of the
 * whole app cut off does once it is launched again.
 *
 * Says it takes tasks other computers ask of it, which every build that
 * answers their asks does, whichever features are on.
 *
 * Only another device reads the file: a phone, or a second computer. So
 * nothing is written, the quit's write included, until a phone uses the
 * workspace (`whenWorkspaceHasPhone`) or a second computer does
 * (`whenWorkspaceHasOtherDevice`), and the file is written at once when one
 * first does.
 */
export function startDeviceStatus({
  chatsStopped,
  countBusy,
  deviceId,
}: {
  /** Whether chats have stopped here for good, as of now. */
  chatsStopped: () => boolean;
  /** Turns running now, tasks included. */
  countBusy: () => Promise<number>;
  deviceId: DeviceId;
}): void {
  const { devicesDir } = mainDevicesFolder();
  /** Whether no chat runs here until a run of the host process starts again. */
  let stopped = chatsStopped();
  let status: DeviceStatus = {
    app: app.getVersion(),
    busy: 0,
    inUse: !stopped && isInUse(),
    // The process's own start, before any turn of this launch.
    launchedAt: stopped
      ? new Date()
      : new Date(Date.now() - process.uptime() * 1000),
    locked: powerMonitor.getSystemIdleState(1) === "locked",
    power: powerMonitor.isOnBatteryPower() ? "battery" : "plugged-in",
    showsNotices: true,
    since: new Date(),
    state: stopped ? "closed" : "awake",
    takesTasks: true,
    takesTurns: true,
    stopsTurns: true,
    holdsTurns: true,
  };
  let written: DeviceStatus | undefined;
  // The file as the last write left it, which the quit's write goes over.
  let writtenFile: Awaited<ReturnType<typeof writeDeviceStatusFile>> = {};
  // One write at a time, so a slow read for one cannot land after the next.
  let queue = Promise.resolve();
  let hasPhone = false;
  let hasOtherDevice = false;
  const isRead = () => hasPhone || hasOtherDevice;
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
        ...(stopped && { busy: 0, state: "closed" }),
        inUse: !stopped && change.state !== "asleep" && isInUse(),
        power: powerMonitor.isOnBatteryPower() ? "battery" : "plugged-in",
      };
      if (next.state !== status.state) {
        next.since = new Date();
      }
      if (!isRead()) {
        status = next;
        return;
      }
      if (reread) {
        const [busy, darkWake] = await Promise.all([
          stopped ? 0 : countBusy().catch(() => status.busy),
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

  const heartbeat = setInterval(() => {
    update(
      "heartbeat",
      { locked: powerMonitor.getSystemIdleState(1) === "locked" },
      { always: true },
    );
  }, DEVICE_STATUS_HEARTBEAT_MS);
  heartbeat.unref();
  const inUseLook = setInterval(() => {
    if (!stopped && isInUse() !== (status.inUse === true)) {
      update("in use", {});
    }
  }, IN_USE_LOOK_MS);
  inUseLook.unref();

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

  const unsubscribe = [
    onHostStoppedForGood(() => {
      stopped = true;
      update("chats stopped", { launchedAt: new Date() }, { reread: false });
    }),
    onHostStarted(() => {
      if (stopped) {
        stopped = false;
        update("chats started", { state: "awake" });
      }
    }),
  ];

  closeStatus = () => {
    for (const stop of unsubscribe) {
      stop();
    }
    clearInterval(heartbeat);
    clearInterval(inUseLook);
    stopLookingForDevice.abort();
    if (!isRead()) {
      return;
    }
    const closed: DeviceStatus = {
      ...status,
      busy: 0,
      inUse: false,
      since: status.state === "closed" ? status.since : new Date(),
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
