import { type WorkspaceAppsConfig } from "../../types";
import ms from "ms";

import { isOffline } from "../connection-drops";
import { onWindowForward } from "../in-front";
import { forgetAppsAsRemoved, publishAppSignIns } from "./connection";
import { checkAppSignIns } from "./sign-in-lost";
import { dropNumbersFromNames } from "./store";

/** How old the last look may be before a window coming forward asks again. */
const STALE_MS = ms("15 minutes");

/**
 * Asks each connected app whether its sign-in still holds, now and as one of
 * the app's windows comes forward with the last look stale. Never on a timer:
 * these are requests to people's services that nobody asked for, and a call
 * an app refuses marks it by itself. An app whose sign-in the service refuses
 * is written down as needing one, which is what Apps and the rail read;
 * nothing here tells the person itself. Skipped with no connection, since an app that cannot be reached
 * says nothing about its sign-in. Answers the stop.
 */
export function startAppSignInChecks(apps: WorkspaceAppsConfig): () => void {
  let checkedAt: number | undefined;
  let checking = false;
  const check = async () => {
    const isFresh =
      checkedAt !== undefined && Date.now() - checkedAt < STALE_MS;
    if (checking || isFresh || isOffline()) {
      return;
    }
    checking = true;
    try {
      const lost = await checkAppSignIns({ apps });
      checkedAt = Date.now();
      if (lost.length > 0) {
        console.info(
          `[app-sign-ins] Signed out of ${lost.map(({ slug, why }) => `${slug} (${why})`).join(", ")}`,
        );
      }
    } catch (error) {
      console.warn("[app-sign-ins] Could not check app sign-ins", error);
    } finally {
      checking = false;
    }
  };
  void check();
  return onWindowForward(() => void check());
}

/**
 * Forgets what this computer stores for apps any computer removed, now and
 * as the apps change (`forgetAppsAsRemoved`), then writes where each app
 * stands here for the workspace's other computers, once the first look has
 * ended, so none reads that a removed app is connected here. That first look
 * is for what was removed while the app was closed. Settles once it is
 * written, and never fails.
 */
export async function forgetThenPublish(
  apps: WorkspaceAppsConfig,
): Promise<void> {
  const couldNotForget = (error: unknown) => {
    console.warn("[app-sign-ins] Could not forget removed apps", error);
  };
  await forgetAppsAsRemoved({
    apps,
    onError: couldNotForget,
    onForgot: (forgot) => {
      console.info(
        `[app-sign-ins] Forgot what was stored for removed apps: ${forgot.map(({ count, slug }) => `${slug} (${count.toString()})`).join(", ")}`,
      );
    },
  }).catch(couldNotForget);
  // What an earlier build named "Gmail 2" goes by the service's name.
  await dropNumbersFromNames().catch((error: unknown) => {
    console.warn("[app-sign-ins] Could not rename numbered apps", error);
  });
  await publishAppSignIns(apps).catch((error: unknown) => {
    console.warn("[app-sign-ins] Could not publish app sign-ins", error);
  });
}
