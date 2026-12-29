import {
  checkAppSignIns,
  dropNumbersFromNames,
  forgetAppsAsRemoved,
  publishAppSignIns,
} from "@instrument-org/workspace/electron";
import { app } from "electron";

import { appsReady } from "./apps";
import { createScopedLogger } from "./electron-logger";
import { getNetworkStatus } from "./network-status";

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
  void forgetThenPublish();
  app.on("browser-window-focus", () => {
    if (Date.now() - checkedAt > STALE_MS) {
      void checkNow();
    }
  });
}

/**
 * What is stored for a removed app goes before where each app stands here is
 * written for the workspace's other computers to read, so none reads that a
 * removed app is connected here. Both go on as apps change; this is for what
 * was removed while the app was closed, and what a build before this one
 * recorded.
 */
async function forgetThenPublish(): Promise<void> {
  const warn = (error: unknown) => {
    log.warn(new Error("Could not forget removed apps", { cause: error }));
  };
  await forgetAppsAsRemoved({
    onError: warn,
    onForgot: (forgot) => {
      log.info(
        `Forgot what was stored for removed apps: ${forgot.map(({ count, slug }) => `${slug} (${count})`).join(", ")}`,
      );
    },
  }).catch(warn);
  // What an earlier build named "Gmail 2" goes by the service's name.
  await dropNumbersFromNames().catch((error: unknown) => {
    log.warn(new Error("Could not rename numbered apps", { cause: error }));
  });
  await publishAppSignIns().catch((error: unknown) => {
    log.warn(new Error("Could not publish app sign-ins", { cause: error }));
  });
}

function checkNow(): Promise<void> {
  if (!appsReady() || getNetworkStatus() === "offline") {
    return Promise.resolve();
  }
  inFlight ??= (async () => {
    try {
      const lost = await checkAppSignIns();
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
