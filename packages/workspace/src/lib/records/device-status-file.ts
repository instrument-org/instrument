import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import {
  type JsonRecord,
  readJsonRecord,
  updateJsonRecord,
} from "../json-record-file";
import { type DeviceId } from "./device-id";

/**
 * What a computer says about whether it can answer right now, in
 * `.instrument/devices/<device>/status.json` beside its `device.json`,
 * written by that computer alone while the app runs: awake, asleep or
 * closed, since when, and what would make a reply slow (a dark wake, a
 * battery, a locked screen, turns already running), and whether it runs
 * tasks other computers ask of it. An app open with its chats stopped for
 * good, which answers nothing, says closed. A phone reads it to show each computer's
 * state on its chat list and to let the person pick which one answers a new
 * chat, and another computer to show it in Settings; the phone writes none.
 *
 * A computer going to sleep writes `asleep` as it goes, which may not reach
 * the sync engine before it sleeps, so a reader also takes a `writtenAt`
 * older than a few heartbeats as asleep.
 */
export const DEVICE_STATUS_FILE_NAME = "status.json";

/** The file's shape, which a reader checks before it reads the rest. */
const DEVICE_STATUS_FORMAT = 1;

/** How often a running app writes the file, whatever changed. */
export const DEVICE_STATUS_HEARTBEAT_MS = 5 * 60 * 1000;

export type DeviceStatus = {
  /** The app's version. */
  app: string;
  /** Turns running now on this computer, its chats' tasks included. */
  busy: number;
  /**
   * On macOS only: whether the system was in a dark wake (a maintenance
   * wake with no display) when this was written, when that could be read.
   */
  darkWake?: boolean;
  /**
   * Whether the person is using this computer: unlocked, with a key or the
   * pointer moved in the last two minutes. Another computer has it show a
   * chat's notice, in place of the phone, while it says so. Written only when true, so a file without it
   * reads as no.
   */
  inUse?: boolean;
  /**
   * When the app was launched, or when its chats last stopped for good
   * while it stayed open. A turn of this computer that last wrote before
   * then is over, whether or not its end was written, as a crash or the
   * power going leaves it.
   */
  launchedAt?: Date;
  locked: boolean;
  power: "battery" | "plugged-in";
  /** When `state` last changed. */
  since: Date;
  /**
   * Whether it shows what another computer's chats tell the person while
   * they use this one (`device-notices-file.ts`). Written only when true:
   * a build before it shows nothing, so nothing waits on it being in use.
   */
  showsNotices?: boolean;
  state: "asleep" | "awake" | "closed";
  /**
   * Whether it runs tasks other computers ask of it, which every build that
   * answers `deviceAsk` does. Older development builds wrote it too, with
   * the Other Computers flag on, and answer only `taskAsk`, so a task asked
   * of one goes unanswered until the asker gives up. Written only when
   * true, so a file without it reads as no.
   */
  takesTasks?: boolean;
  /**
   * Whether it runs the chat turns other devices ask of it (`deviceAsk` of
   * kind `turn`), which every build that answers them does. Written only
   * when true, so a file without it reads as no.
   */
  takesTurns?: boolean;
  /**
   * Whether it stops a chat's turn by the message it answers (`message` of a
   * `deviceAsk` of kind `stop`), whoever started it. Written only when true:
   * a build before it refuses such a stop, so a phone offers none.
   */
  stopsTurns?: boolean;
  /**
   * Whether it still answers a turn asked while it was asleep, for as long
   * as the ask says it waits (`waitsUntil` of a `deviceAsk`). Written only
   * when true: a build before it refuses one older than `TAKE_MS`, so a
   * phone asks it for no longer.
   */
  holdsTurns?: boolean;
};

/** The file's contents for a status written at `writtenAt`. */
export function deviceStatusFile(
  status: DeviceStatus,
  writtenAt: Date,
): JsonRecord {
  return {
    format: DEVICE_STATUS_FORMAT,
    writtenAt: writtenAt.toISOString(),
    state: status.state,
    since: status.since.toISOString(),
    launchedAt: status.launchedAt?.toISOString(),
    // Set to nothing when unknown, so a value an earlier write left is
    // dropped rather than carried forward.
    darkWake: status.darkWake,
    power: status.power,
    locked: status.locked,
    inUse: status.inUse === true ? true : undefined,
    busy: status.busy,
    app: status.app,
    showsNotices: status.showsNotices === true ? true : undefined,
    takesTasks: status.takesTasks === true ? true : undefined,
    takesTurns: status.takesTurns === true ? true : undefined,
    stopsTurns: status.stopsTurns === true ? true : undefined,
    holdsTurns: status.holdsTurns === true ? true : undefined,
  };
}

/** Whether two statuses would write the same file but for `writtenAt`. */
export function isSameDeviceStatus(a: DeviceStatus, b: DeviceStatus): boolean {
  return (
    a.app === b.app &&
    a.busy === b.busy &&
    a.darkWake === b.darkWake &&
    (a.inUse === true) === (b.inUse === true) &&
    a.launchedAt?.getTime() === b.launchedAt?.getTime() &&
    a.locked === b.locked &&
    a.power === b.power &&
    (a.showsNotices === true) === (b.showsNotices === true) &&
    a.since.getTime() === b.since.getTime() &&
    a.state === b.state &&
    (a.takesTasks === true) === (b.takesTasks === true) &&
    (a.takesTurns === true) === (b.takesTurns === true) &&
    (a.stopsTurns === true) === (b.stopsTurns === true) &&
    (a.holdsTurns === true) === (b.holdsTurns === true)
  );
}

function statusFilePath(devicesDir: string, device: DeviceId): string {
  return path.join(devicesDir, device, DEVICE_STATUS_FILE_NAME);
}

/**
 * How old a `writtenAt` gets before a reader takes the computer as asleep
 * since then, whatever the file says: a few missed heartbeats.
 */
export const DEVICE_STATUS_STALE_MS = 12 * 60 * 1000;

/** What a reader takes from another computer's status file. */
export type DeviceState = {
  /** The app's version, where the file has one. */
  app?: string;
  /** Turns running there now, while it reads as awake. */
  busy?: number;
  /** Whether the person is using it, while it reads as awake. */
  inUse: boolean;
  /** When its app was launched; none from a build that doesn't write it. */
  launchedAt?: Date;
  /** Where the file says. */
  power?: DeviceStatus["power"];
  showsNotices: boolean;
  since: Date;
  state: DeviceStatus["state"];
  stopsTurns: boolean;
  takesTasks: boolean;
  takesTurns: boolean;
};

/**
 * What a computer's status file says of it at `now`, or none when there is no
 * file, it cannot be read, or it is a format this build does not know. A
 * file not written for `DEVICE_STATUS_STALE_MS` reads as asleep since it was
 * written, unless it says closed. A field that does not read is left out.
 */
export async function readDeviceState({
  device,
  devicesDir,
  now = Date.now(),
}: {
  device: DeviceId;
  devicesDir: string;
  now?: number;
}): Promise<DeviceState | undefined> {
  const read = await readJsonRecord(statusFilePath(devicesDir, device));
  if (read.kind !== "read" || read.record.format !== DEVICE_STATUS_FORMAT) {
    return undefined;
  }
  const {
    app,
    busy,
    inUse,
    launchedAt,
    power,
    showsNotices,
    since,
    state,
    stopsTurns,
    takesTasks,
    takesTurns,
    writtenAt,
  } = read.record;
  const sinceAt = typeof since === "string" ? Date.parse(since) : NaN;
  const launchTime =
    typeof launchedAt === "string" ? Date.parse(launchedAt) : NaN;
  const writtenTime =
    typeof writtenAt === "string" ? Date.parse(writtenAt) : NaN;
  if (
    (state !== "asleep" && state !== "awake" && state !== "closed") ||
    Number.isNaN(sinceAt) ||
    Number.isNaN(writtenTime)
  ) {
    return undefined;
  }
  const stale = state === "awake" && now - writtenTime > DEVICE_STATUS_STALE_MS;
  const awake = state === "awake" && !stale;
  return {
    ...(typeof app === "string" ? { app } : {}),
    ...(awake && typeof busy === "number" && Number.isInteger(busy) && busy >= 0
      ? { busy }
      : {}),
    inUse: awake && inUse === true,
    ...(Number.isNaN(launchTime) ? {} : { launchedAt: new Date(launchTime) }),
    ...(power === "battery" || power === "plugged-in" ? { power } : {}),
    showsNotices: showsNotices === true,
    since: new Date(stale ? writtenTime : sinceAt),
    state: stale ? "asleep" : state,
    stopsTurns: stopsTurns === true,
    takesTasks: takesTasks === true,
    takesTurns: takesTurns === true,
  };
}

/**
 * Writes this device's status file. Answers with the file as it stands
 * afterward, for `writeDeviceStatusFileSync` to write over.
 */
export function writeDeviceStatusFile({
  device,
  devicesDir,
  status,
  writtenAt = new Date(),
}: {
  device: DeviceId;
  /** The workspace's devices folder (`workspaceLayout(…).devicesDir`). */
  devicesDir: string;
  status: DeviceStatus;
  writtenAt?: Date;
}): Promise<JsonRecord> {
  return updateJsonRecord(statusFilePath(devicesDir, device), () =>
    deviceStatusFile(status, writtenAt),
  );
}

/**
 * `writeDeviceStatusFile` for the last moment of a quit, which ends in
 * `app.exit` and waits on nothing. Atomic like it, and reads nothing, since
 * a synced file may not be on disk to read: it writes over `written`, the
 * file as the last write left it, so fields a newer build wrote are kept.
 */
export function writeDeviceStatusFileSync({
  device,
  devicesDir,
  status,
  written = {},
  writtenAt = new Date(),
}: {
  device: DeviceId;
  devicesDir: string;
  status: DeviceStatus;
  written?: JsonRecord;
  writtenAt?: Date;
}): void {
  const file = statusFilePath(devicesDir, device);
  const next = Object.fromEntries(
    Object.entries({
      ...written,
      ...deviceStatusFile(status, writtenAt),
    }).filter(([, value]) => value !== undefined),
  );
  const temporary = `${file}.${process.pid.toString()}.closing.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(temporary, JSON.stringify(next, null, 2), "utf8");
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

/**
 * The root power domain's "System Capabilities" in `ioreg -n IOPMrootDomain`
 * output, the bits `IOPM.h` names `kIOPMSystemCapability*`, or none when the
 * output does not have it.
 */
export function parseSystemCapabilities(ioreg: string): number | undefined {
  const match = /"System Capabilities"\s*=\s*(\d+)/.exec(ioreg);
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

/** `kIOPMSystemCapabilityGraphics`: the display is up. */
const GRAPHICS_CAPABILITY = 0x2;

/**
 * Whether the system is in a dark wake: running without graphics. A full
 * wake reads 15 (CPU, graphics, audio, network) and stays 15 while only the
 * display sleeps; a dark wake reads 9 (CPU and network).
 */
export function isDarkWake(capabilities: number): boolean {
  return (capabilities & GRAPHICS_CAPABILITY) === 0;
}

const run = promisify(execFile);

/**
 * Whether this Mac is in a dark wake now, read from `ioreg`, since macOS has
 * no API that says so; none off macOS or when it cannot be read.
 */
export async function readDarkWake(
  platform: NodeJS.Platform = process.platform,
): Promise<boolean | undefined> {
  if (platform !== "darwin") {
    return undefined;
  }
  try {
    const { stdout } = await run(
      "/usr/sbin/ioreg",
      ["-n", "IOPMrootDomain", "-r", "-d1"],
      { encoding: "utf8", timeout: 5000 },
    );
    const capabilities = parseSystemCapabilities(stdout);
    return capabilities === undefined ? undefined : isDarkWake(capabilities);
  } catch {
    return undefined;
  }
}
