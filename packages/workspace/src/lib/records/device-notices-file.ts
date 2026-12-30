import ms from "ms";
import path from "node:path";
import { z } from "zod";

import { ChatIdSchema } from "../../schemas/chat-id";
import {
  type JsonRecord,
  readJsonRecord,
  updateJsonRecord,
} from "../json-record-file";
import { devicesInUse } from "./device-file";
import { type DeviceId } from "./device-id";

/**
 * What a computer's chats have to tell the person while they use another of
 * their computers, in `.instrument/devices/<device>/notices.json`, written by
 * the computer the chat ran on, whole, for the one in use to show as a
 * notification of its own. Only a computer whose `status.json` says
 * `showsNotices` does.
 *
 * A notice is for the moment: a reader passes over one older than
 * {@link NOTICE_FRESH_MS}, and its writer takes it out of the file, since it
 * repeats a chat's words outside the chat's own records.
 */
export const DEVICE_NOTICES_FILE_NAME = "notices.json";

/** The file's shape, which a reader checks before it reads the rest. */
const DEVICE_NOTICES_FORMAT = 1;

/** How long after it is written a notice is still shown. */
export const NOTICE_FRESH_MS = ms("10 minutes");

const DeviceNoticeSchema = z.object({
  /** When it was written, epoch milliseconds. */
  at: z.number(),
  body: z.string(),
  chat: ChatIdSchema,
  /** Whether a scheduled run that finished has news; absent for any other turn, and from a build that doesn't say. */
  hasNews: z.boolean().optional(),
  /** Whether a turn ended or the chat waits on the person. */
  kind: z.enum(["done", "needs-you"]),
  /** Whether a scheduled run is what finished. */
  scheduled: z.boolean().optional(),
  title: z.string(),
});

export type DeviceNotice = z.output<typeof DeviceNoticeSchema>;

export const DeviceNoticeFromSchema = DeviceNoticeSchema.extend({
  /** The computer that wrote it. */
  device: z.string(),
});

function noticesFilePath(devicesDir: string, device: DeviceId): string {
  return path.join(devicesDir, device, DEVICE_NOTICES_FILE_NAME);
}

/** The file's notices still fresh at `now`; one this build cannot read is passed over. */
function freshNotices(record: JsonRecord, now: number): DeviceNotice[] {
  if (
    record.format !== DEVICE_NOTICES_FORMAT ||
    !Array.isArray(record.notices)
  ) {
    return [];
  }
  return record.notices.flatMap((notice: unknown) => {
    const read = DeviceNoticeSchema.safeParse(notice);
    return read.success && now - read.data.at < NOTICE_FRESH_MS
      ? [read.data]
      : [];
  });
}

/** Adds a notice to this device's file, taking out the old ones. */
export async function writeDeviceNotice({
  device,
  devicesDir,
  notice,
}: {
  device: DeviceId;
  /** The workspace's devices folder (`workspaceLayout(…).devicesDir`). */
  devicesDir: string;
  notice: DeviceNotice;
}): Promise<void> {
  await updateJsonRecord(noticesFilePath(devicesDir, device), (record) => ({
    format: DEVICE_NOTICES_FORMAT,
    notices: [...freshNotices(record, notice.at), notice],
  }));
}

/** Takes the old notices out of this device's file, where it has any. */
export async function dropOldDeviceNotices({
  device,
  devicesDir,
  now = Date.now(),
}: {
  device: DeviceId;
  devicesDir: string;
  now?: number;
}): Promise<void> {
  await updateJsonRecord(noticesFilePath(devicesDir, device), (record) => {
    const notices = freshNotices(record, now);
    return record.format !== DEVICE_NOTICES_FORMAT ||
      !Array.isArray(record.notices) ||
      notices.length === record.notices.length
      ? undefined
      : { notices };
  });
}

/** The fresh notices of every device using the workspace but `device`. */
export async function noticesFromOtherDevices({
  device,
  devicesDir,
  now = Date.now(),
}: {
  device: DeviceId;
  devicesDir: string;
  now?: number;
}): Promise<z.output<typeof DeviceNoticeFromSchema>[]> {
  const others = (await devicesInUse({ devicesDir, now })).filter(
    (each) => each.device !== device,
  );
  const read = await Promise.all(
    others.map(async (each) => {
      const file = await readJsonRecord(
        noticesFilePath(devicesDir, each.device),
      );
      return file.kind === "read"
        ? freshNotices(file.record, now).map((notice) => ({
            ...notice,
            device: each.device,
          }))
        : [];
    }),
  );
  return read.flat();
}
