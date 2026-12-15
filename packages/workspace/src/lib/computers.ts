import fs from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import {
  DEVICE_ID_PATTERN,
  type DeviceId,
  DeviceIdSchema,
} from "./records/device-id";
import { readJsonRecord } from "./json-record-file";
import { localRecordsLayout } from "./local-records/local-layout";
import { readDeviceFile } from "./records/device-file";
import {
  DEVICE_STATUS_FILE_NAME,
  DEVICE_STATUS_HEARTBEAT_MS,
} from "./records/device-status-file";
import { getWorkspaceConfig } from "./workspace-config";

/**
 * The person's computers using this workspace, as each says in its own
 * folder under `.instrument/devices/` (read in the local copy, which the
 * copier keeps): its name and platform from `device.json`, and how it
 * stands from `status.json`. A phone runs no tasks, so it is never one.
 */
export interface Computer {
  device: DeviceId;
  name: string;
  /** `process.platform` of the computer. */
  platform: string;
  form?: "desktop" | "laptop";
  state: ComputerState;
  /** Whether it starts tasks other computers ask of it. */
  takesTasks: boolean;
  /** The app's version on it, when its status says. */
  app?: string;
  /** This computer. */
  here: boolean;
}

export type ComputerState =
  | { kind: "asleep" | "closed"; since: Date }
  | { kind: "awake" }
  /** A computer whose build writes no status, or whose status is not here yet. */
  | { kind: "unknown" };

/**
 * How long a computer that says it is awake stays so without writing again:
 * two heartbeats and room for the sync service, as the phone reads it. A
 * Mac often cannot sync that it is going to sleep before it sleeps.
 */
const QUIET_MS = 2 * DEVICE_STATUS_HEARTBEAT_MS + 2 * 60 * 1000;

/** How long a computer goes unseen before it counts as one no longer in use. */
const IN_USE_MS = 30 * 24 * 60 * 60 * 1000;

const PHONE_PLATFORM = "ios";

const DEVICE_FOLDER = new RegExp(`^${DEVICE_ID_PATTERN}$`);

const StatusSchema = z.object({
  app: z.string().optional(),
  format: z.literal(1),
  since: z.coerce.date().optional(),
  state: z.enum(["asleep", "awake", "closed"]),
  takesTasks: z.boolean().optional(),
  writtenAt: z.coerce.date(),
});

/** The computers using the workspace, this one first, then the rest by name. */
export async function listComputers({
  devicesDir = defaultDevicesDir(),
  now = new Date(),
  thisDevice = getWorkspaceConfig().deviceId,
}: {
  devicesDir?: string;
  now?: Date;
  thisDevice?: DeviceId;
} = {}): Promise<Computer[]> {
  const entries = await fs.readdir(devicesDir).catch(() => []);
  const found = await Promise.all(
    entries
      .filter((name) => DEVICE_FOLDER.test(name))
      .map((name) =>
        readComputer({
          device: DeviceIdSchema.parse(name),
          devicesDir,
          now,
          thisDevice,
        }),
      ),
  );
  return found
    .filter((computer) => computer !== undefined)
    .toSorted(
      (a, b) => Number(b.here) - Number(a.here) || a.name.localeCompare(b.name),
    );
}

/**
 * The computer a name or device id given to `--on` means, among `computers`:
 * an exact device id, else a name matched without regard to case. Two
 * computers of the same name need the id.
 */
export function findComputer(
  computers: Computer[],
  named: string,
): { computer: Computer } | { error: string } {
  const wanted = named.trim();
  const byId = computers.find(({ device }) => device === wanted);
  if (byId) {
    return { computer: byId };
  }
  const byName = computers.filter(
    ({ name }) => name.toLowerCase() === wanted.toLowerCase(),
  );
  if (byName.length === 1 && byName[0]) {
    return { computer: byName[0] };
  }
  if (byName.length > 1) {
    return {
      error: `${byName.length} computers are called "${wanted}"; name one by its id: ${byName.map(({ device }) => device).join(", ")}.`,
    };
  }
  return {
    error: `no computer called "${wanted}". \`instrument computers\` lists them.`,
  };
}

async function readComputer({
  device,
  devicesDir,
  now,
  thisDevice,
}: {
  device: DeviceId;
  devicesDir: string;
  now: Date;
  thisDevice: DeviceId;
}): Promise<Computer | undefined> {
  const file = await readDeviceFile({ device, devicesDir });
  if (!file || file.platform === PHONE_PLATFORM) {
    return undefined;
  }
  const here = device === thisDevice;
  const read = await readJsonRecord(
    path.join(devicesDir, device, DEVICE_STATUS_FILE_NAME),
  );
  const status =
    read.kind === "read" ? StatusSchema.safeParse(read.record) : undefined;
  const parsed = status?.success ? status.data : undefined;
  const seen = [file.seenAt, parsed?.writtenAt.toISOString()]
    .filter((at) => at !== undefined)
    .map((at) => new Date(at).getTime());
  if (
    !here &&
    seen.length > 0 &&
    now.getTime() - Math.max(...seen) > IN_USE_MS
  ) {
    return undefined;
  }
  const raw = await readJsonRecord(
    path.join(devicesDir, device, "device.json"),
  );
  const form = raw.kind === "read" ? formOf(raw.record) : undefined;
  return {
    device,
    here,
    name: file.name,
    platform: file.platform,
    ...(form && { form }),
    ...(parsed?.app && { app: parsed.app }),
    state: here ? { kind: "awake" } : stateOf(parsed, now),
    takesTasks: parsed?.takesTasks === true,
  };
}

function stateOf(
  status: z.output<typeof StatusSchema> | undefined,
  now: Date,
): ComputerState {
  if (!status) {
    return { kind: "unknown" };
  }
  const since = status.since ?? status.writtenAt;
  if (status.state !== "awake") {
    return { kind: status.state, since };
  }
  return now.getTime() - status.writtenAt.getTime() > QUIET_MS
    ? { kind: "asleep", since: status.writtenAt }
    : { kind: "awake" };
}

/** The computer's form, from a `device.json` that says it. */
function formOf(file: Record<string, unknown>): Computer["form"] {
  const { form } = file;
  return form === "laptop" || form === "desktop" ? form : undefined;
}

function defaultDevicesDir(): string {
  return localRecordsLayout(getWorkspaceConfig().workspaceMachineDir)
    .devicesDir;
}

/**
 * Whether this computer's flag for tasks on other computers is on: the
 * person's say that it asks tasks of their other computers and runs the
 * ones they ask of it.
 */
export function otherComputersOn(): boolean {
  return getWorkspaceConfig().isFeatureOn?.("other_computers") === true;
}
