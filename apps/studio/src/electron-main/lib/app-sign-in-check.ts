import { fromWireError } from "@instrument-org/workspace/electron";
import { app } from "electron";

import { appsReady } from "./apps-ready";
import { createScopedLogger } from "./electron-logger";
import { followHost } from "./follow-host";
import { getNetworkStatus } from "./network-status";
import { hostClient } from "./workspace-host-client";

const log = createScopedLogger("AppSignIns");

/** How old the last look may be before the window coming forward asks again. */
const STALE_MS = 15 * 60 * 1000;

let checkedAt = 0;
let inFlight: Promise<void> | undefined;
let started = false;

/**
 * Forgets what this computer stores for apps another one removed, publishes
 * where each app stands on this computer, and asks each connected
 * app whether its sign-in still holds: once the
 * workspace is up, and when a window comes forward after the last look went
 * stale. An app whose sign-in the service refuses is written down as
 * needing one, which is what Apps and the rail read; nothing here tells the
 * person itself. Skipped with no connection, since an app that cannot be
 * reached says nothing about its sign-in.
 */
export function startAppSignInChecks(): void {
  void checkNow();
  if (started) {
    return;
  }
  started = true;
  forgetThenPublish();
  app.on("browser-window-focus", () => {
    if (Date.now() - checkedAt > STALE_MS) {
      void checkNow();
    }
  });
}

/**
 * Follows each run of the workspace's process as it forgets what is stored
 * for removed apps, then writes where each app stands here for the
 * workspace's other computers. The forgetting goes on as apps change; the
 * first look is for what was removed while the app was closed, and what a
 * build before this one recorded.
 */
function forgetThenPublish(): void {
  followHost(
    (host, signal) =>
      host.internal.appConnections.forgetThenPublish(undefined, { signal }),
    {
      each: (settled) => {
        if ("forgot" in settled) {
          log.info(
            `Forgot what was stored for removed apps: ${settled.forgot.map(({ count, slug }) => `${slug} (${count})`).join(", ")}`,
          );
          return;
        }
        log.warn(
          new Error(
            settled.failed === "forget"
              ? "Could not forget removed apps"
              : "Could not publish app sign-ins",
            { cause: fromWireError(settled.error) },
          ),
        );
      },
      what: "the removed apps to forget",
    },
  );
}

function checkNow(): Promise<void> {
  if (!appsReady() || getNetworkStatus() === "offline") {
    return Promise.resolve();
  }
  inFlight ??= (async () => {
    try {
      const lost = await hostClient().internal.appConnections.checkAppSignIns();
      checkedAt = Date.now();
      if (lost.length > 0) {
        log.info(
          `Signed out of ${lost.map(({ slug, why }) => `${slug} (${why})`).join(", ")}`,
        );
      }
    } catch (error) {
      log.warn(new Error("Could not check app sign-ins", { cause: error }));
    }
  })().finally(() => {
    inFlight = undefined;
  });
  return inFlight;
}
