import { type ChatId } from "../../schemas/chat-id";
import { type DeviceId } from "../../schemas/device-id";
import { tellApp } from "../agent-news";
import { computerWith, listComputers } from "../computers";
import { readDismissals, writeDismissals } from "../dismissals";
import { devicesInUse } from "../records/device-file";
import { readDeviceState } from "../records/device-status-file";
import { type MissedRuns } from "./missed-runs";

/**
 * Tells the person that the computer that runs a chat's schedule is asleep or
 * closed and let its run times pass. It is told once for each stretch of
 * them, on the one computer they are using: the time told through is kept
 * where every computer reads it, and of several in use the first by id tells
 * it. Answers `later` where it isn't to be told yet, as while that computer
 * is awake or nobody is using this one.
 */
export async function tellOfMissedRun({
  chatId,
  deviceId,
  devicesDir,
  missed,
  runsOn,
}: {
  chatId: ChatId;
  /** The device this process runs as. */
  deviceId: DeviceId;
  devicesDir: string;
  missed: MissedRuns;
  runsOn: DeviceId;
}): Promise<"done" | "later"> {
  const key = `missed-run/${chatId}`;
  const told = (await readDismissals())[key]?.about;
  if (told !== undefined && Number(told) >= missed.first) {
    return "done";
  }
  const computers = await listComputers({ devicesDir, thisDevice: deviceId });
  const computer = computerWith(computers, runsOn);
  if (computer === undefined || computer.here) {
    return "done";
  }
  const { kind } = computer.state;
  if (
    (kind !== "asleep" && kind !== "closed") ||
    !(await isFirstInUse({ deviceId, devicesDir }))
  ) {
    return "later";
  }
  await writeDismissals({
    [key]: { about: missed.last.toString(), at: Date.now() },
  });
  tellApp({
    away: kind,
    chatId,
    computer: computer.name,
    type: "scheduledRunMissed",
  });
  return "done";
}

/** Whether the person is using this computer, and no other in use comes before it by id. */
async function isFirstInUse({
  deviceId,
  devicesDir,
}: {
  deviceId: DeviceId;
  devicesDir: string;
}): Promise<boolean> {
  const inUse = async (device: DeviceId) =>
    (await readDeviceState({ device, devicesDir }))?.inUse === true;
  const others = (await devicesInUse({ devicesDir, now: Date.now() })).filter(
    ({ device }) => device < deviceId,
  );
  return (
    (await inUse(deviceId)) &&
    !(await Promise.all(others.map(({ device }) => inUse(device)))).includes(
      true,
    )
  );
}
