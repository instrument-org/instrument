import { timeZoneStateOf } from "@instrument-org/workspace/workspace-host-main";
import { type TimeZoneState } from "@instrument-org/workspace/workspace-host-protocol";

import { readOnChange } from "./read-on-change";
import { whenSystemSettingsMayChange } from "./system-settings";

/** Main's time zone, as the host reads it. */
export const timeZoneState = readOnChange<TimeZoneState>({
  onChange: whenSystemSettingsMayChange,
  read: timeZoneStateOf,
});
