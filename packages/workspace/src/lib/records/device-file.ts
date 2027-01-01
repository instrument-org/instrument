import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

import { readJsonRecord, updateJsonRecord } from "../json-record-file";
import { watchDevices } from "../synced-store/watch-devices";
import { windowsPowerShell } from "../windows-system-program";
import { DEVICE_FILE_NAME } from "../workspace-layout";
import { type DeviceId, DeviceIdSchema } from "./device-id";

/**
 * What a device says about itself to every other reader of the workspace,
 * in `.instrument/devices/<device>/device.json`, written by that device
 * alone: the name a person knows the computer by and its platform, so a
 * record's device id can be shown as "Alex's MacBook Pro", when it last
 * ran the app, to within a week, so a reader can set aside a computer no
 * longer in use, and where it keeps its home folder and the workspace, so a
 * path it wrote is read where the same place is on another (`device-places.ts`).
 *
 * A device stands for a person. Devices whose files name no `person` are
 * all the workspace's owner, which is every device today. A service that
 * vouches for who is behind a device (an Instrument account, or one hosted
 * by anyone else) may add `person: { id, name, issuer }`, `issuer` naming
 * that service; this build writes none and carries one forward untouched.
 * A device id never spans two people, so a device that changes person
 * starts as a new device.
 */

export { DEVICE_FILE_NAME };

/**
 * What kind of computer a device is, for its icon: a laptop has a built-in
 * battery, a desktop has none.
 */
export type ComputerForm = "desktop" | "laptop";

const DeviceFileSchema = z.object({
  /**
   * A `ComputerForm`; none when it could not be read, from a build before
   * this field, or from the phone. A string, so a kind a later build writes
   * does not make the whole file unreadable.
   */
  form: z.string().optional(),
  /**
   * The computer's own hardware, as `hardwareIdOf` hashes it, which a new
   * name or a reinstall of the app leaves the same; none from a build before
   * this field, from the phone, or where the system names none.
   */
  hardware: z.string().optional(),
  /** The computer's home folder, as a host path; none from a build before this field. */
  home: z.string().optional(),
  /** The computer's own name, as its system shows it. */
  name: z.string().min(1),
  /** `process.platform` of the computer the device runs on. */
  platform: z.string(),
  /**
   * When the app last ran on it, written again once a week while it does;
   * none from a build before this field, or from the phone.
   */
  seenAt: z.string().optional(),
  /** The workspace's folder on the computer, as a host path; none from a build before this field. */
  workspace: z.string().optional(),
});

export type DeviceFile = z.output<typeof DeviceFileSchema>;

/** How old `seenAt` gets before a running app writes it again. */
const SEEN_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * How long since a computer's `seenAt` before it no longer counts as using
 * the workspace.
 */
export const DEVICE_IN_USE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Writes this device's file when what it says has changed or its `seenAt`
 * is a week old, so a launch that changes nothing leaves the synced folder
 * alone. Fields this build does not write stay as the file had them, and so
 * does a `form` this launch could not read, or a `hardware` it has none for.
 */
export async function writeDeviceFile({
  device,
  devicesDir,
  file,
  now = new Date(),
}: {
  device: DeviceId;
  /** The workspace's devices folder (`workspaceLayout(…).devicesDir`). */
  devicesDir: string;
  file: Omit<DeviceFile, "form" | "seenAt"> & { form?: ComputerForm };
  now?: Date;
}): Promise<void> {
  await updateJsonRecord(
    path.join(devicesDir, device, DEVICE_FILE_NAME),
    (current) => {
      const seenAt =
        typeof current.seenAt === "string" ? Date.parse(current.seenAt) : NaN;
      return current.name === file.name &&
        current.platform === file.platform &&
        current.home === file.home &&
        current.workspace === file.workspace &&
        (file.form === undefined || current.form === file.form) &&
        (file.hardware === undefined || current.hardware === file.hardware) &&
        now.getTime() - seenAt < SEEN_REFRESH_MS
        ? undefined
        : {
            ...file,
            form: file.form ?? current.form,
            hardware: file.hardware ?? current.hardware,
            seenAt: now.toISOString(),
          };
    },
  );
}

/**
 * What a device's own file says, or none when the file is not there yet
 * (still syncing) or cannot be read.
 */
export async function readDeviceFile({
  device,
  devicesDir,
}: {
  device: DeviceId;
  devicesDir: string;
}): Promise<DeviceFile | undefined> {
  const read = await readJsonRecord(
    path.join(devicesDir, device, DEVICE_FILE_NAME),
  );
  if (read.kind !== "read") {
    return undefined;
  }
  const file = DeviceFileSchema.safeParse(read.record);
  return file.success ? file.data : undefined;
}

/**
 * The name a device's own file gives the computer, or none when the file is
 * not there yet (still syncing) or cannot be read.
 */
export async function readDeviceName(place: {
  device: DeviceId;
  devicesDir: string;
}): Promise<string | undefined> {
  return (await readDeviceFile(place))?.name;
}

/** What of a device's file says which computer it is on. */
export type ComputerIdentity = Pick<
  DeviceFile,
  "hardware" | "home" | "name" | "platform"
>;

/**
 * Whether two devices are on one computer: a preview build or a reinstall is
 * a device of its own, with the same platform and home folder on the same
 * hardware, whatever the computer is called. Where either file names no
 * hardware, the computer's name stands in for it, which two computers can
 * share. A file from a build before `home` matches no other.
 */
export function isSameComputer(
  a: ComputerIdentity,
  b: ComputerIdentity,
): boolean {
  return (
    a.home !== undefined &&
    a.home === b.home &&
    a.platform === b.platform &&
    (a.hardware === undefined || b.hardware === undefined
      ? a.name === b.name
      : a.hardware === b.hardware)
  );
}

/** Whether two devices are on one computer for certain: `isSameComputer`, with both files naming the hardware. */
export function isSameHardware(
  a: ComputerIdentity,
  b: ComputerIdentity,
): boolean {
  return a.hardware !== undefined && b.hardware !== undefined
    ? isSameComputer(a, b)
    : false;
}

/** The platform the iPhone app writes into its `device.json`. */
export const PHONE_PLATFORM = "ios";

/** The device folders in the devices folder, none when it cannot be read. */
async function deviceFolders(devicesDir: string): Promise<DeviceId[]> {
  let folders: string[];
  try {
    folders = await fs.readdir(devicesDir);
  } catch {
    return [];
  }
  return folders.flatMap((folder) => {
    const device = DeviceIdSchema.safeParse(folder);
    return device.success ? [device.data] : [];
  });
}

/**
 * Whether a phone has used the workspace: some device's `device.json` names
 * the platform the iPhone app writes. A computer writes `chat-list.json`
 * only for a phone to read, sent whole to the sync engine again on every
 * write, so it writes none while no phone has used the workspace.
 */
export async function workspaceHasPhone(devicesDir: string): Promise<boolean> {
  const platforms = await Promise.all(
    (await deviceFolders(devicesDir)).map(async (folder) => {
      const read = await readJsonRecord(
        path.join(devicesDir, folder, DEVICE_FILE_NAME),
      );
      return read.kind === "read" ? read.record.platform : undefined;
    }),
  );
  return platforms.includes(PHONE_PLATFORM);
}

/** Whether a device is a phone, by what its `device.json` says. */
export async function isPhone({
  device,
  devicesDir,
}: {
  device: DeviceId;
  devicesDir: string;
}): Promise<boolean> {
  const file = await readDeviceFile({ device, devicesDir });
  return file?.platform === PHONE_PLATFORM;
}

/**
 * Whether a device's file says it uses the workspace: a phone once it has,
 * since it writes no `seenAt`, and a computer while its `seenAt` is within
 * `DEVICE_IN_USE_MS`.
 */
function isDeviceInUse(file: DeviceFile, now = Date.now()): boolean {
  if (file.platform === PHONE_PLATFORM) {
    return true;
  }
  const seenAt = Date.parse(file.seenAt ?? "");
  return !Number.isNaN(seenAt) && now - seenAt <= DEVICE_IN_USE_MS;
}

/**
 * Whether a computer whose own files are here may still use the workspace:
 * its `seenAt` is within `DEVICE_IN_USE_MS`, or its `device.json` is not
 * here yet or says nothing of when.
 */
export async function mayDeviceBeInUse(
  place: { device: DeviceId; devicesDir: string },
  now = Date.now(),
): Promise<boolean> {
  const seenAt = Date.parse((await readDeviceFile(place))?.seenAt ?? "");
  return Number.isNaN(seenAt) || now - seenAt <= DEVICE_IN_USE_MS;
}

/**
 * Every device using the workspace (`isDeviceInUse`) with its file, in the
 * order of their folders' names. A device whose file is not there yet or
 * cannot be read is left out.
 */
export async function devicesInUse({
  devicesDir,
  now = Date.now(),
}: {
  devicesDir: string;
  now?: number;
}): Promise<{ device: DeviceId; file: DeviceFile }[]> {
  const read = await Promise.all(
    (await deviceFolders(devicesDir)).sort().map(async (device) => ({
      device,
      file: await readDeviceFile({ device, devicesDir }),
    })),
  );
  return read.flatMap(({ device, file }) =>
    file !== undefined && isDeviceInUse(file, now) ? [{ device, file }] : [],
  );
}

/**
 * Whether a device other than `device` uses the workspace
 * (`devicesInUse`): a phone, or a second computer. A computer writes
 * `status.json` only for another device to read, sent whole to the sync
 * engine again on every write, so it writes none while it is alone.
 */
export async function workspaceHasOtherDevice({
  device,
  devicesDir,
  now,
}: {
  device: DeviceId;
  devicesDir: string;
  now?: number;
}): Promise<boolean> {
  return (await devicesInUse({ devicesDir, now })).some(
    (each) => each.device !== device,
  );
}

/** How long a burst of watch events is gathered before a look. */
const DEVICES_SETTLE_MS = 250;

/**
 * How often the devices folder is looked at again while it has not shown
 * what is waited for, for a `device.json` the watch did not hear of, as when
 * the watch could not start.
 */
const DEVICES_LOOK_EVERY_MS = 5 * 60 * 1000;

type WhenDevicesOptions = {
  devicesDir: string;
  platform?: NodeJS.Platform;
  settleMs?: number;
  signal?: AbortSignal;
};

/**
 * Answers true once a phone has used the workspace (`workspaceHasPhone`):
 * at once when one already has, and otherwise a moment after a phone's
 * `device.json` arrives, heard through a watch on the devices folder. Answers
 * false when `signal` aborts first. The watch and the look behind it end as
 * it answers, and never keep the process alive.
 */
export function whenWorkspaceHasPhone(
  options: WhenDevicesOptions,
): Promise<boolean> {
  return whenDevicesShow(() => workspaceHasPhone(options.devicesDir), options);
}

/**
 * Answers true once a device other than `device` uses the workspace
 * (`workspaceHasOtherDevice`), as `whenWorkspaceHasPhone` answers for a
 * phone.
 */
export function whenWorkspaceHasOtherDevice({
  device,
  ...options
}: WhenDevicesOptions & { device: DeviceId }): Promise<boolean> {
  return whenDevicesShow(
    () => workspaceHasOtherDevice({ device, devicesDir: options.devicesDir }),
    options,
  );
}

function whenDevicesShow(
  look: () => Promise<boolean>,
  {
    devicesDir,
    platform = process.platform,
    settleMs = DEVICES_SETTLE_MS,
    signal,
  }: WhenDevicesOptions,
): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    let answered = false;
    let settleTimer: NodeJS.Timeout | undefined;
    const answer = (found: boolean) => {
      if (answered) {
        return;
      }
      answered = true;
      clearTimeout(settleTimer);
      clearInterval(lookTimer);
      stopWatch();
      signal?.removeEventListener("abort", onAbort);
      resolve(found);
    };
    const lookNow = async () => {
      if (!answered && (await look())) {
        answer(true);
      }
    };
    const onAbort = () => {
      answer(false);
    };
    const stopWatch = watchDevices({
      devicesDir,
      isOurs: (name) => name === DEVICE_FILE_NAME,
      onChange: () => {
        clearTimeout(settleTimer);
        settleTimer = setTimeout(() => void lookNow(), settleMs);
      },
      // A watch that fails leaves the look below to find the device.
      onError: () => undefined,
      persistent: false,
      platform,
    });
    const lookTimer = setInterval(() => void lookNow(), DEVICES_LOOK_EVERY_MS);
    lookTimer.unref();
    signal?.addEventListener("abort", onAbort);
    void lookNow();
  });
}

const run = promisify(execFile);

/**
 * The name a person gave the computer: macOS's Computer Name ("Alex's
 * MacBook Pro") where it can be read, the host name everywhere else.
 */
export async function readComputerName(
  platform: NodeJS.Platform = process.platform,
): Promise<string> {
  if (platform === "darwin") {
    try {
      const { stdout } = await run(
        "/usr/sbin/scutil",
        ["--get", "ComputerName"],
        {
          encoding: "utf8",
          timeout: 5000,
        },
      );
      const name = stdout.trim();
      if (name !== "") {
        return name;
      }
    } catch {
      // The host name below says which computer it is all the same.
    }
  }
  return os.hostname();
}

/**
 * The form `pmset -g batt` says a Mac is: one with a built-in battery lists
 * `-InternalBattery-0`, and one without lists none, or only a UPS plugged
 * into it. None when the output is not `pmset`'s.
 */
export function formFromPmset(output: string): ComputerForm | undefined {
  if (output.includes("InternalBattery")) {
    return "laptop";
  }
  return output.includes("Now drawing from") ? "desktop" : undefined;
}

/**
 * The form a count of Windows' `Win32_Battery` instances says a PC is; none
 * when the output is not a count.
 */
export function formFromBatteryCount(output: string): ComputerForm | undefined {
  const text = output.trim();
  if (!/^\d+$/.test(text)) {
    return undefined;
  }
  return Number(text) > 0 ? "laptop" : "desktop";
}

/**
 * The form Linux's power supplies say a computer is: a laptop has one whose
 * `type` is `Battery` and that powers the system itself, where a wireless
 * mouse's or keyboard's battery says `scope` `Device`. None when the folder
 * cannot be read, as in a container.
 */
export async function formFromPowerSupplies(
  dir = "/sys/class/power_supply",
): Promise<ComputerForm | undefined> {
  let supplies: string[];
  try {
    supplies = await fs.readdir(dir);
  } catch {
    return undefined;
  }
  const readLine = (supply: string, name: string) =>
    fs
      .readFile(path.join(dir, supply, name), "utf8")
      .then((text) => text.trim())
      .catch(() => undefined);
  const batteries = await Promise.all(
    supplies.map(
      async (supply) =>
        (await readLine(supply, "type")) === "Battery" &&
        (await readLine(supply, "scope")) !== "Device",
    ),
  );
  return batteries.includes(true) ? "laptop" : "desktop";
}

/**
 * Whether this computer is a laptop or a desktop, from whether it has a
 * built-in battery; none when that cannot be read. Reads in a few hundred
 * milliseconds at most on macOS and Linux; on Windows it starts PowerShell,
 * which can take a few seconds, so nothing waits on it at launch.
 */
export async function readComputerForm(
  platform: NodeJS.Platform = process.platform,
): Promise<ComputerForm | undefined> {
  try {
    if (platform === "darwin") {
      const { stdout } = await run("/usr/bin/pmset", ["-g", "batt"], {
        encoding: "utf8",
        timeout: 5000,
      });
      return formFromPmset(stdout);
    }
    if (platform === "win32") {
      const { stdout } = await run(
        windowsPowerShell(),
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "(Get-CimInstance -ClassName Win32_Battery | Measure-Object).Count",
        ],
        { encoding: "utf8", timeout: 15_000, windowsHide: true },
      );
      return formFromBatteryCount(stdout);
    }
    return await formFromPowerSupplies();
  } catch {
    return undefined;
  }
}
