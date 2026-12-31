import { type WorkspaceDevice } from "@/client/components/settings/computers-section";
import { DeviceIdSchema } from "@instrument-org/workspace/client";

/** One of the person's computers as `workspace.devices.live` lists it: another Mac this version runs on, unless said otherwise. */
export function workspaceDevice({
  device,
  ...rest
}: Partial<Omit<WorkspaceDevice, "device">> & {
  device: string;
}): WorkspaceDevice {
  return {
    installs: [],
    name: device,
    platform: "darwin",
    runsSchedules: true,
    thisDevice: false,
    ...rest,
    device: DeviceIdSchema.parse(device),
  };
}
