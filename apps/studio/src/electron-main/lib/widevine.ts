import { createScopedLogger } from "@/electron-main/lib/electron-logger";
import { components } from "electron";

const log = createScopedLogger("widevine");

/**
 * Installs the Widevine module a protected page plays through (Spotify,
 * Netflix) when this computer has none, and logs the one it has. Chromium's
 * component updater fetches it from Google and keeps it current.
 *
 * Nothing waits on it. A module installed by an earlier launch is registered
 * as Chromium starts; on the launch that installs it, a page that asked before
 * the install finished plays after a reload.
 */
export function installWidevine(): void {
  const startedAt = performance.now();
  components.whenReady([components.WIDEVINE_CDM_ID]).then(
    () => {
      const status = components.status()[components.WIDEVINE_CDM_ID];
      log.info(
        `ready version=${status?.version ?? "none"} status=${status?.status ?? "none"} after=${Math.round(performance.now() - startedAt)}ms`,
      );
    },
    (error: unknown) => {
      log.warn(`not installed error=${String(error)}`);
    },
  );
}
