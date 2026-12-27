import { type DeviceId } from "./records/device-id";
import { localRecordsLayout } from "./local-records/local-layout";
import { workspaceHasOtherDevice } from "./records/device-file";
import { type ListedModel } from "./records/device-models-file";
import { listWorkspaceDevices } from "./records/workspace-devices";
import { getWorkspaceConfig, hasWorkspaceConfig } from "./workspace-config";
import { workspacePlaces } from "./workspace-places";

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
  /** The models it lists, where it lists any this build reads. */
  models?: ListedModel[];
  state: ComputerState;
  /** When its app was launched, where it says; never of this computer. */
  launchedAt?: Date;
  /** Whether it starts tasks other computers ask of it. */
  takesTasks: boolean;
  /** Whether it answers messages other devices ask of it. */
  takesTurns: boolean;
  /** Whether it stops a chat's turn by the message it answers, whoever began it. */
  stopsTurns: boolean;
  /** This computer. */
  here: boolean;
}

type ComputerState =
  | { kind: "asleep" | "closed"; since: Date }
  | { kind: "awake" }
  /** A computer whose build writes no status, or whose status is not here yet. */
  | { kind: "unknown" };

/**
 * The computers using the workspace (`listWorkspaceDevices`), this one
 * first, then the rest by name.
 */
export async function listComputers({
  devicesDir = defaultDevicesDir(),
  now = new Date(),
  thisDevice = workspacePlaces().deviceId,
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
  return devices.map(
    (device): Computer => ({
      device: device.device,
      ...(device.form && { form: device.form }),
      ...(device.models && { models: device.models }),
      here: device.thisDevice,
      ...(!device.thisDevice &&
        device.state?.launchedAt && { launchedAt: device.state.launchedAt }),
      name: device.name,
      platform: device.platform,
      state: device.thisDevice
        ? { kind: "awake" }
        : device.state
          ? device.state.state === "awake"
            ? { kind: "awake" }
            : { kind: device.state.state, since: device.state.since }
          : { kind: "unknown" },
      stopsTurns: device.state?.stopsTurns === true,
      takesTasks: device.state?.takesTasks === true,
      takesTurns: device.state?.takesTurns === true,
    }),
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
  return localRecordsLayout(workspacePlaces().workspaceMachineDir).devicesDir;
}

/** Set once another device is seen using the workspace, which stays so. */
let otherDeviceSeen = false;

/**
 * Whether a device other than this computer uses the workspace
 * (`workspaceHasOtherDevice`, which decides whether it writes
 * `status.json`): until one does, nothing asks this computer anything.
 */
export async function otherDeviceUsesWorkspace({
  devicesDir = defaultDevicesDir(),
  thisDevice = workspacePlaces().deviceId,
}: {
  devicesDir?: string;
  thisDevice?: DeviceId;
} = {}): Promise<boolean> {
  otherDeviceSeen ||= await workspaceHasOtherDevice({
    device: thisDevice,
    devicesDir,
  });
  return otherDeviceSeen;
}

/**
 * Whether this computer's flag for tasks on other computers is on: the
 * person's say that it offers to start tasks on their other computers.
 * It answers what they ask of it either way.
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
