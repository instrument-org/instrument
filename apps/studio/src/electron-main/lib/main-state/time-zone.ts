import { timeZoneStateOf } from "@instrument-org/workspace/workspace-host-main";
import { type TimeZoneState } from "@instrument-org/workspace/workspace-host-protocol";
import { app, powerMonitor } from "electron";

import { readOnChange } from "./read-on-change";

/** How often main reads the time zone again with no window coming to the front. */
const TIME_ZONE_READ_MS = 60_000;

/**
 * Main's time zone, as the host reads it: Electron raises no event when
 * the system's changes, so main reads it again as the computer wakes, as a
 * window comes to the front and once a minute.
 */
export const timeZoneState = readOnChange<TimeZoneState>({
  onChange: (readSoon) => {
    const timer = setInterval(readSoon, TIME_ZONE_READ_MS);
    powerMonitor.on("resume", readSoon);
    app.on("browser-window-focus", readSoon);
    return () => {
      clearInterval(timer);
      powerMonitor.off("resume", readSoon);
      app.off("browser-window-focus", readSoon);
    };
  },
  read: timeZoneStateOf,
});
