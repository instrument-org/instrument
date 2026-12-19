import {
  SettingsCard,
  SettingsPageBody,
  SettingsPageHead,
  SettingsRow,
  SettingsRowIcon,
} from "@/client/components/settings/settings-layout";
import { getSharedNow } from "@/client/lib/relative-time";
import { osConventions } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { DesktopIcon } from "@phosphor-icons/react/Desktop";
import { LaptopIcon } from "@phosphor-icons/react/Laptop";
import { MonitorIcon } from "@phosphor-icons/react/Monitor";
import { useQuery } from "@tanstack/react-query";
import { differenceInCalendarDays } from "date-fns/differenceInCalendarDays";
import { format } from "date-fns/format";

export type WorkspaceDevice =
  RPCOutput["workspace"]["devices"]["live"] extends AsyncIterable<
    (infer Device)[]
  >
    ? Device
    : never;

/** How long a computer's last launch stays “this week” before it is a date. */
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Every computer using the Instrument folder, each with what it
 * is and whether it is awake, this one first.
 */
export function ComputersSection() {
  const { data: devices } = useQuery(
    rpcClient.workspace.devices.live.experimental_liveOptions(),
  );
  return (
    <SettingsPageBody>
      <SettingsPageHead title="Computers">
        Computers using this Instrument folder.
      </SettingsPageHead>
      {devices && devices.length > 0 ? (
        <SettingsCard>
          {devices.map((device) => (
            <SettingsRow
              description={deviceLine(device, getSharedNow())}
              key={device.device}
              lead={
                <SettingsRowIcon>
                  <DeviceIcon form={device.form} />
                </SettingsRowIcon>
              }
              title={device.name}
            />
          ))}
        </SettingsCard>
      ) : null}
    </SettingsPageBody>
  );
}

export function DeviceIcon({
  className,
  form,
}: {
  className?: string;
  form: WorkspaceDevice["form"];
}) {
  switch (form) {
    case "desktop": {
      return <DesktopIcon className={className} />;
    }
    case "laptop": {
      return <LaptopIcon className={className} />;
    }
    default: {
      return <MonitorIcon className={className} />;
    }
  }
}

/**
 * The line under a device's name: this computer as its system names it, and
 * another computer's state from its status file, or when it last ran the app
 * where it writes none.
 */
export function deviceLine(
  device: WorkspaceDevice,
  now: number,
): string | undefined {
  if (device.thisDevice) {
    return osConventions().computer;
  }
  if (device.state) {
    switch (device.state.state) {
      case "awake": {
        return "Awake";
      }
      case "asleep": {
        return `Asleep since ${sinceWords(new Date(device.state.since), now)}`;
      }
      case "closed": {
        return "Closed";
      }
    }
  }
  if (device.seenAt === undefined) {
    return undefined;
  }
  // A computer writes when it last ran the app once a week, so a date within
  // the week says no more than this.
  return now - device.seenAt < WEEK_MS
    ? "Seen this week"
    : `Last seen ${format(device.seenAt, "MMM d")}`;
}

/** A moment as “since” reads it: a time today, then yesterday, a weekday, a date. */
function sinceWords(date: Date, now: number): string {
  const days = differenceInCalendarDays(now, date);
  if (days <= 0) {
    return format(date, "p");
  }
  if (days === 1) {
    return "yesterday";
  }
  return days < 7 ? format(date, "EEEE") : format(date, "MMM d");
}
