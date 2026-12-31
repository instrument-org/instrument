import { type ChatId } from "../../schemas/chat-id";
import { type DeviceId } from "../../schemas/device-id";
import { chatSchedule, setChatSchedule } from "../chat-settings";
import {
  devicesInUse,
  isSameHardware,
  readDeviceFile,
} from "../records/device-file";
import {
  DEVICE_STATUS_STALE_MS,
  readDeviceState,
} from "../records/device-status-file";

/**
 * How another install of the app on this same computer stands (a preview
 * build, or the one before a reset or a reinstall): `running` while it may
 * run its own schedules, `left` once it can't be. None for any other
 * computer's device, and for one that can't be told for certain from
 * another computer (`isSameHardware`).
 */
export async function otherInstall({
  device,
  deviceId,
  devicesDir,
  now = Date.now(),
  settledMs,
}: {
  device: DeviceId;
  /** The device this process runs as. */
  deviceId: DeviceId;
  devicesDir: string;
  now?: number;
  /**
   * How long this app has been up with the computer awake, past the wait
   * after a launch or a sleep; negative within that wait.
   */
  settledMs: number;
}): Promise<"left" | "running" | undefined> {
  const [own, other] = await Promise.all(
    [deviceId, device].map((each) =>
      readDeviceFile({ device: each, devicesDir }),
    ),
  );
  if (device === deviceId || !own || !other || !isSameHardware(own, other)) {
    return undefined;
  }
  const state = await readDeviceState({ device, devicesDir, now });
  // An install says it is closed as it quits. One that says asleep, or
  // nothing yet, may be running: this computer is awake, and it writes its
  // status only once it sees another device in the workspace. So it is given
  // as long to write as a status that stopped being written.
  const isLeft =
    state?.state === "awake"
      ? false
      : state?.state === "closed"
        ? settledMs >= 0
        : settledMs >= DEVICE_STATUS_STALE_MS;
  if (!isLeft) {
    return "running";
  }
  // With several running here, only the first by id takes a schedule over.
  const running = await Promise.all(
    (await devicesInUse({ devicesDir, now }))
      .filter(
        (each) =>
          each.device < deviceId &&
          each.device !== device &&
          isSameHardware(own, each.file),
      )
      .map(async (each) =>
        readDeviceState({ device: each.device, devicesDir, now }),
      ),
  );
  return running.some((each) => each?.state === "awake") ? "running" : "left";
}

/**
 * Has `deviceId` run the schedule of `chatId` in place of `from`, another
 * install on this computer that is `left`; says whether it did, which it
 * doesn't where the schedule has changed since.
 */
export async function takeOverSchedule({
  chatId,
  deviceId,
  from,
}: {
  chatId: ChatId;
  deviceId: DeviceId;
  from: DeviceId;
}): Promise<boolean> {
  const schedule = (await chatSchedule(chatId))?.schedule;
  if (schedule?.runsOn !== from) {
    return false;
  }
  const written = await setChatSchedule(chatId, {
    ...schedule,
    runsOn: deviceId,
  });
  if (written.isErr()) {
    throw written.error;
  }
  return true;
}
