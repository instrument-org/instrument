import ms from "ms";
import path from "node:path";

import { readJsonRecord } from "../json-record-file";
import { DEVICE_IN_USE_MS, devicesInUse, PHONE_PLATFORM } from "./device-file";
import { type DeviceId } from "./device-id";

/**
 * Whether a phone or an iPad has the app open in front of the person, in
 * `.instrument/devices/<device>/in-use.json`, written by that device alone:
 * as the app comes to the front, every minute it stays there, and as it
 * leaves. Each computer reads it, to hold a notification from their other
 * phones and iPads meanwhile (`phone-notices.ts` in Studio).
 *
 * A computer says the same in `status.json`. A phone writes a file of its
 * own, since the iPhone app looks at every `status.json` every two seconds
 * and brings down only a computer's, so one from a phone would have it read
 * the devices folder again on each look.
 */
export const IN_USE_FILE_NAME = "in-use.json";

/** The file's shape, which a reader checks before it reads the rest. */
const IN_USE_FORMAT = 1;

/**
 * How long after it is written an `inUse` still counts: two of the phone's
 * one-minute beats and what iCloud takes to bring one, for a phone that
 * could not write as the app left the screen.
 */
export const PHONE_IN_USE_MS = ms("3 minutes");

/** What a phone's file says at `now`, or none when it cannot be read. */
async function readInUse({
  device,
  devicesDir,
  now,
}: {
  device: DeviceId;
  devicesDir: string;
  now: number;
}): Promise<undefined | { age: number; inUse: boolean }> {
  const read = await readJsonRecord(
    path.join(devicesDir, device, IN_USE_FILE_NAME),
  );
  if (read.kind !== "read" || read.record.format !== IN_USE_FORMAT) {
    return undefined;
  }
  const { inUse, writtenAt } = read.record;
  const age =
    now - (typeof writtenAt === "string" ? Date.parse(writtenAt) : NaN);
  return Number.isNaN(age)
    ? undefined
    : { age, inUse: inUse === true && age <= PHONE_IN_USE_MS };
}

/**
 * Whether the person has the app open on a phone or an iPad while another of
 * theirs could be told. With only one there is nothing to hold: the app shows
 * no notification while it is open, and one held would come late to a phone
 * just put away. One whose app was not opened for `DEVICE_IN_USE_MS`, such as
 * an install since replaced, is not counted.
 */
export async function isPhoneInUse({
  devicesDir,
  now = Date.now(),
}: {
  devicesDir: string;
  now?: number;
}): Promise<boolean> {
  const phones = (await devicesInUse({ devicesDir, now })).filter(
    ({ file }) => file.platform === PHONE_PLATFORM,
  );
  const said = await Promise.all(
    phones.map(({ device }) => readInUse({ device, devicesDir, now })),
  );
  const opened = said.filter(
    (each) => each !== undefined && each.age <= DEVICE_IN_USE_MS,
  );
  return opened.length > 1 && opened.some((each) => each?.inUse);
}
