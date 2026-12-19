import { type ComputerForm, devicesInUse, PHONE_PLATFORM } from "./device-file";
import { type DeviceId } from "./device-id";
import { type ListedModel, readDeviceModels } from "./device-models-file";
import { type DeviceState, readDeviceState } from "./device-status-file";

/** A computer using the workspace, as Settings › Computers lists it. */
export type WorkspaceDevice = {
  device: DeviceId;
  /** What it is, for its icon; none where its file does not say. */
  form?: ComputerForm;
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
 * own. Devices that say the same name, platform and home folder are one
 * computer under several app data folders (a preview build, a reinstall), so
 * only one of them is listed (`sameComputerFirst`).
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
      }): Promise<WorkspaceDevice & { home?: string }> => {
        const form =
          file.form === "desktop" || file.form === "laptop"
            ? file.form
            : undefined;
        const seenAt = Date.parse(file.seenAt ?? "");
        const [state, models] = await Promise.all([
          readDeviceState({ device: each, devicesDir, now }),
          readDeviceModels({ device: each, devicesDir }),
        ]);
        return {
          device: each,
          ...(form === undefined ? {} : { form }),
          ...(file.home === undefined ? {} : { home: file.home }),
          ...(models === undefined ? {} : { models }),
          name: file.name,
          platform: file.platform,
          ...(Number.isNaN(seenAt) ? {} : { seenAt: new Date(seenAt) }),
          ...(state === undefined ? {} : { state }),
          thisDevice: each === device,
        };
      },
    ),
  );
  const kept = new Map<string, WorkspaceDevice>();
  for (const { home, ...each } of devices.toSorted(sameComputerFirst)) {
    // A file from a build before `home` matches no other.
    const key =
      home === undefined
        ? each.device
        : JSON.stringify([each.platform, each.name, home]);
    if (!kept.has(key)) {
      kept.set(key, each);
    }
  }
  return [...kept.values()].toSorted(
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
function sameComputerFirst(a: WorkspaceDevice, b: WorkspaceDevice): number {
  const heard = (device: WorkspaceDevice) =>
    Math.max(device.state?.since.getTime() ?? 0, device.seenAt?.getTime() ?? 0);
  return (
    Number(b.thisDevice) - Number(a.thisDevice) ||
    Number(b.state?.state === "awake") - Number(a.state?.state === "awake") ||
    heard(b) - heard(a)
  );
}
