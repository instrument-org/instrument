import { type DeviceId } from "./records/device-id";
import { localRecordsLayout } from "./local-records/local-layout";
import { listWorkspaceDevices } from "./records/workspace-devices";
import { getWorkspaceConfig, hasWorkspaceConfig } from "./workspace-config";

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
  /** This computer. */
  here: boolean;
}

type ComputerState =
  | { kind: "asleep" | "closed"; since: Date }
  | { kind: "awake" }
  /** A computer whose build writes no status, or whose status is not here yet. */
  | { kind: "unknown" };

/**
 * The computers using the workspace (`listWorkspaceDevices`, phones left
 * out), this one first, then the rest by name.
 */
export async function listComputers({
  devicesDir = defaultDevicesDir(),
  now = new Date(),
  thisDevice = getWorkspaceConfig().deviceId,
}: {
  devicesDir?: string;
  now?: Date;
  thisDevice?: DeviceId;
} = {}): Promise<Computer[]> {
  const devices = await listWorkspaceDevices({
    device: thisDevice,
    devicesDir,
    now: now.getTime(),
  });
  return devices.flatMap((device): Computer[] =>
    device.form === "phone"
      ? []
      : [
          {
            device: device.device,
            ...(device.form && { form: device.form }),
            here: device.thisDevice,
            name: device.name,
            platform: device.platform,
            state: device.thisDevice
              ? { kind: "awake" }
              : device.state
                ? device.state.state === "awake"
                  ? { kind: "awake" }
                  : { kind: device.state.state, since: device.state.since }
                : { kind: "unknown" },
            takesTasks: device.state?.takesTasks === true,
          },
        ],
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
  // The bash worker's config has no functions; the command runs on the
  // main thread.
  if (!hasWorkspaceConfig()) {
    return false;
  }
  const config = getWorkspaceConfig();
  return (
    "isFeatureOn" in config && config.isFeatureOn?.("other_computers") === true
  );
}
