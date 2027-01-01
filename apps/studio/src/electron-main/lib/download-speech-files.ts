import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import {
  removeOtherSpeechVersions,
  speechDownload,
} from "@instrument-org/workspace/speech-download";
import ms from "ms";

import { logger } from "./electron-logger";
import { getNetworkStatus } from "./network-status";
import { getRuntimeDir } from "./runtime-dir";

/** How long the app is left alone first. */
const SETTLE_MS = ms("1 minute");
/** How long between looks for a connection where there is none. */
const OFFLINE_MS = ms("1 minute");
/** The wait after a failure, doubling with each up to the longest. */
const FIRST_RETRY_MS = ms("10 minutes");
const LONGEST_RETRY_MS = ms("6 hours");

/**
 * Downloads the speech model and every voice in the background, the person's
 * own voice first, so Listen and `speak` have them before they are asked
 * for, then deletes those of other versions. Nobody asked for it, so a
 * failure goes only in the log and it is tried again. Resolves once they are
 * all here.
 */
export async function downloadSpeechFiles(): Promise<void> {
  await pause(SETTLE_MS);
  const runtimeDir = getRuntimeDir();
  let wait = FIRST_RETRY_MS;
  for (;;) {
    if (getNetworkStatus() === "offline") {
      await pause(OFFLINE_MS);
      continue;
    }
    try {
      await speechDownload(runtimeDir).getAll(
        getMachinePreferences().get("listenVoice"),
      );
      break;
    } catch (error) {
      logger.warn("Could not download the speech model and voices", error);
      await pause(wait);
      wait = Math.min(wait * 2, LONGEST_RETRY_MS);
    }
  }
  await removeOtherSpeechVersions(runtimeDir);
}

/** A wait that doesn't keep the app from quitting. */
function pause(time: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, time).unref();
  });
}
