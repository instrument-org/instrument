import { devicesInUse, PHONE_PLATFORM } from "./device-file";
import { type DeviceId } from "./device-id";
import { type DeviceState, readDeviceState } from "./device-status-file";

/** A device using the workspace, as Settings › Computers lists it. */
export type WorkspaceDevice = {
  device: DeviceId;
  /** What it is, for its icon; none for a computer whose file does not say. */
  form?: "desktop" | "laptop" | "phone";
  name: string;
  platform: string;
  /** When its app last ran there, to within a week; none from a phone. */
  seenAt?: Date;
  /** What its status file says, where it has one (`readDeviceState`). */
  state?: DeviceState;
  /** Whether it is the device this process runs as. */
  thisDevice: boolean;
};

/**
 * Every device using the workspace (`devicesInUse`), with what its status
 * file says: `device` first, then the rest by name.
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
  const devices = await Promise.all(
    (await devicesInUse({ devicesDir, now })).map(
      async ({ device: each, file }): Promise<WorkspaceDevice> => {
        const form =
          file.platform === PHONE_PLATFORM
            ? "phone"
            : file.form === "desktop" || file.form === "laptop"
              ? file.form
              : undefined;
        const seenAt = Date.parse(file.seenAt ?? "");
        const state = await readDeviceState({
          device: each,
          devicesDir,
          now,
        });
        return {
          device: each,
          ...(form === undefined ? {} : { form }),
          name: file.name,
          platform: file.platform,
          ...(Number.isNaN(seenAt) ? {} : { seenAt: new Date(seenAt) }),
          ...(state === undefined ? {} : { state }),
          thisDevice: each === device,
        };
      },
    ),
  );
  return devices.toSorted(
    (a, b) =>
      Number(b.thisDevice) - Number(a.thisDevice) ||
      a.name.localeCompare(b.name),
  );
}
