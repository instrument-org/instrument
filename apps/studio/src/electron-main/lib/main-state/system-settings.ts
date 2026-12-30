import { app, powerMonitor } from "electron";

/** How often main reads the system's settings again with no window coming to the front. */
const SYSTEM_SETTINGS_READ_MS = 60_000;

/**
 * Calls `readSoon` when the system's own settings (its time zone, region
 * and languages) may have changed, until the function it returns is called:
 * Electron raises no event when one does, so main reads them again as the
 * computer wakes, as a window comes to the front and once a minute.
 */
export function whenSystemSettingsMayChange(readSoon: () => void): () => void {
  const timer = setInterval(readSoon, SYSTEM_SETTINGS_READ_MS);
  powerMonitor.on("resume", readSoon);
  app.on("browser-window-focus", readSoon);
  return () => {
    clearInterval(timer);
    powerMonitor.off("resume", readSoon);
    app.off("browser-window-focus", readSoon);
  };
}
