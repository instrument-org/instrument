import {
  type ComputerForm,
  type ComputerIdentity,
  devicesInUse,
  isSameComputer,
  isSameHardware,
  PHONE_PLATFORM,
} from "./device-file";
import { type DeviceId } from "./device-id";
import {
  type ListedConnection,
  readDeviceConnections,
} from "./device-connections-file";
import { type ListedModel, readDeviceModels } from "./device-models-file";
import { type DeviceState, readDeviceState } from "./device-status-file";

/** A computer using the workspace, as Settings › Computers lists it. */
export type WorkspaceDevice = {
  /** The connections its file lists (`readDeviceConnections`); none where it lists none this build can read. */
  connections?: ListedConnection[];
  device: DeviceId;
  /** What it is, for its icon; none where its file does not say. */
  form?: ComputerForm;
  /**
   * The same computer's other devices, left out of the list: an earlier or a
   * second install there. This computer's are only the ones that are its own
   * for certain (`isSameHardware`), since what one of those has is this one's.
   */
  installs: DeviceId[];
  /** The models its file lists (`readDeviceModels`); none where it lists none this build can read. */
  models?: ListedModel[];
  name: string;
  platform: string;
  /** When its app last ran there, to within a week. */
  seenAt?: Date;
  /** What its status file says, where it has one (`readDeviceState`). */
  state?: DeviceState;
  /** Whether it is the device this process runs as. */
  thisDevice: boolean;
};

/**
 * Every computer using the workspace (`devicesInUse`), with what its status
 * file says: `device` first, then the rest by name. Phones are left out: a
 * phone takes no tasks, and each install of the phone app is a device of its
 * own. Devices on one computer (`isSameComputer`) are its several app data
 * folders (a preview build, a reinstall), so only one of them is listed
 * (`sameComputerFirst`).
 */
export async function listWorkspaceDevices({
  device,
  devicesDir,
  now = Date.now(),
}: {
  device: DeviceId;
  devicesDir: string;
  now?: number;
}): Promise<WorkspaceDevice[]> {
  const inUse = (await devicesInUse({ devicesDir, now })).filter(
    ({ file }) => file.platform !== PHONE_PLATFORM,
  );
  const devices = await Promise.all(
    inUse.map(
      async ({
        device: each,
        file,
      }): Promise<{
        file: ComputerIdentity;
        listed: Omit<WorkspaceDevice, "installs">;
      }> => {
        const form =
          file.form === "desktop" || file.form === "laptop"
            ? file.form
            : undefined;
        const seenAt = Date.parse(file.seenAt ?? "");
        const [state, models, connections] = await Promise.all([
          readDeviceState({ device: each, devicesDir, now }),
          readDeviceModels({ device: each, devicesDir }),
          readDeviceConnections({ device: each, devicesDir }),
        ]);
        return {
          file,
          listed: {
            ...(connections === undefined ? {} : { connections }),
            device: each,
            ...(form === undefined ? {} : { form }),
            ...(models === undefined ? {} : { models }),
            name: file.name,
            platform: file.platform,
            ...(Number.isNaN(seenAt) ? {} : { seenAt: new Date(seenAt) }),
            ...(state === undefined ? {} : { state }),
            thisDevice: each === device,
          },
        };
      },
    ),
  );
  // Those that name their hardware first, so one that names none joins a
  // computer rather than bringing two of the same name together.
  const computers: (typeof devices)[] = [];
  for (const each of devices.toSorted(
    (a, b) =>
      Number(b.file.hardware !== undefined) -
      Number(a.file.hardware !== undefined),
  )) {
    const same = computers.find((installs) =>
      installs.some(({ file }) => isSameComputer(file, each.file)),
    );
    if (same) {
      same.push(each);
    } else {
      computers.push([each]);
    }
  }
  return computers
    .flatMap((installs) => {
      const [first, ...others] = installs.toSorted((a, b) =>
        sameComputerFirst(a.listed, b.listed),
      );
      return first === undefined
        ? []
        : {
            ...first.listed,
            installs: others
              .filter(
                ({ file }) =>
                  !first.listed.thisDevice || isSameHardware(first.file, file),
              )
              .map(({ listed }) => listed.device),
          };
    })
    .toSorted(
      (a, b) =>
        Number(b.thisDevice) - Number(a.thisDevice) ||
        a.name.localeCompare(b.name),
    );
}

/**
 * Which of two devices on one computer to list: the one this process runs
 * as, then one awake, then the one heard from last (its status, or when its
 * app last ran).
 */
function sameComputerFirst(
  a: Omit<WorkspaceDevice, "installs">,
  b: Omit<WorkspaceDevice, "installs">,
): number {
  const heard = (device: Omit<WorkspaceDevice, "installs">) =>
    Math.max(device.state?.since.getTime() ?? 0, device.seenAt?.getTime() ?? 0);
  return (
    Number(b.thisDevice) - Number(a.thisDevice) ||
    Number(b.state?.state === "awake") - Number(a.state?.state === "awake") ||
    heard(b) - heard(a)
  );
}
