import path from "node:path";
import { z } from "zod";

import {
  type JsonRecord,
  readJsonRecord,
  updateJsonRecord,
} from "../json-record-file";
import { type DeviceId } from "./device-id";

/**
 * The connections a computer reaches models through (its accounts, its keys
 * and Instrument), in `.instrument/devices/<device>/connections.json` beside
 * its `models.json`, written by that computer alone, whole, when they change,
 * for the other devices using the workspace to read
 * (`workspace.devices.live`). A listing: nothing happens when it arrives or
 * changes.
 *
 * What a person needs to tell one account from another, and nothing that
 * signs in to it: never a key, a token or an address a key is sent to. A
 * connection's id means something only on the computer that wrote it, which
 * finds the connection by it when an ask names one (`modelForListed`).
 */
export const DEVICE_CONNECTIONS_FILE_NAME = "connections.json";

/**
 * The file's shape. A reader refuses any other, so a later shape that an
 * older build would misread takes a new number, and a field added to this
 * one does not.
 */
const DEVICE_CONNECTIONS_FORMAT = 1;

/** How much of an account's plan was used when that computer last read it. */
export const ListedUsageSchema = z.object({
  /** When it was read, as an ISO date. */
  readAt: z.string(),
  windows: z.array(
    z.object({
      /** The window, as `fetch-usage.ts` names it: "5-hour", "Weekly". */
      label: z.string(),
      /** When the window starts over, as an ISO date. */
      resetsAt: z.string().optional(),
      /** Percent of the window used, 0 to 100. */
      used: z.number(),
    }),
  ),
});

export const ListedConnectionSchema = z.object({
  /** Who it is signed in to, as a chat's model setting says it (`accountFingerprint`), where it is an account. */
  account: z.string().optional().catch(undefined),
  /** Whether new chats start on it there. */
  default: z.boolean().optional(),
  id: z.string(),
  /** As that computer's model picker names it: an account's email only where its plan has several. */
  name: z.string(),
  /** Its kind of provider (`anthropic`, `claude-account`). */
  provider: z.string(),
  /** Whether it is an account signed out without the person asking, which lists no models until they sign in there again. */
  signedOut: z.boolean().optional(),
  usage: ListedUsageSchema.optional().catch(undefined),
});

/** One connection a computer lists. */
export type ListedConnection = z.output<typeof ListedConnectionSchema>;

/** The file's contents for connections written at `writtenAt`. */
function deviceConnectionsFile(
  connections: readonly ListedConnection[],
  writtenAt: Date,
): JsonRecord {
  return {
    format: DEVICE_CONNECTIONS_FORMAT,
    writtenAt: writtenAt.toISOString(),
    connections: connections.map(
      ({
        account,
        default: isDefault,
        id,
        name,
        provider,
        signedOut,
        usage,
      }) => ({
        id,
        provider,
        name,
        ...(account !== undefined ? { account } : {}),
        ...(isDefault === true ? { default: true } : {}),
        ...(signedOut === true ? { signedOut: true } : {}),
        ...(usage ? { usage } : {}),
      }),
    ),
  };
}

/** Whether two lists would write the same file but for `writtenAt`. */
export function isSameConnectionList(
  a: readonly ListedConnection[],
  b: readonly ListedConnection[],
): boolean {
  return (
    JSON.stringify(deviceConnectionsFile(a, new Date(0))) ===
    JSON.stringify(deviceConnectionsFile(b, new Date(0)))
  );
}

function connectionsFilePath(devicesDir: string, device: DeviceId): string {
  return path.join(devicesDir, device, DEVICE_CONNECTIONS_FILE_NAME);
}

/**
 * The connections a computer's file lists, or none when there is no file (a
 * build from before it), it cannot be read, or it is a format this build
 * does not know. Fields this build does not know are passed over, and a
 * connection missing one it needs is left out.
 */
export async function readDeviceConnections({
  device,
  devicesDir,
}: {
  device: DeviceId;
  devicesDir: string;
}): Promise<ListedConnection[] | undefined> {
  const read = await readJsonRecord(connectionsFilePath(devicesDir, device));
  if (
    read.kind !== "read" ||
    read.record.format !== DEVICE_CONNECTIONS_FORMAT ||
    !Array.isArray(read.record.connections)
  ) {
    return undefined;
  }
  return read.record.connections.flatMap((connection: unknown) => {
    const parsed = ListedConnectionSchema.safeParse(connection);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * Writes this device's connections file, keeping the fields a newer build
 * wrote beside the list (`json-record-file.ts`).
 */
export function writeDeviceConnectionsFile({
  connections,
  device,
  devicesDir,
  writtenAt = new Date(),
}: {
  connections: readonly ListedConnection[];
  device: DeviceId;
  /** The workspace's devices folder (`workspaceLayout(…).devicesDir`). */
  devicesDir: string;
  writtenAt?: Date;
}): Promise<JsonRecord> {
  return updateJsonRecord(connectionsFilePath(devicesDir, device), () =>
    deviceConnectionsFile(connections, writtenAt),
  );
}
