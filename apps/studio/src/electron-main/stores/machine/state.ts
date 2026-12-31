import {
  attemptsAt,
  nextAttempts,
  type RelaunchView,
} from "@/electron-main/lib/idle-restart-policy";
import { publisher } from "@/electron-main/rpc/publisher";
import { SetupRecordSchema } from "@/shared/setup";
import { app } from "electron";
import { defineStore } from "@/electron-main/stores/store";
import { z } from "zod";

import { MACHINE_STATE_NAME } from "./names";

/**
 * What the app remembers about this computer, whichever workspace is open.
 * Per-workspace state is in `workspace/state.ts`.
 */
const MachineStateSchema = z.object({
  /**
   * The restarts the app made on its own to install an update
   * (`lib/idle-restart.ts`): the attempts at one version from the version
   * that made them, when the last one went, and, for the launch it ends in,
   * how the window was left and whether the restart happened in view.
   */
  automaticRestart: z
    .object({
      attempts: z
        .object({ count: z.number(), from: z.string(), to: z.string() })
        .optional(),
      lastAt: z.number().optional(),
      relaunch: z
        .object({
          at: z.number(),
          inView: z.boolean().optional(),
          view: z.enum(["front", "hidden", "minimized"]),
        })
        .optional(),
    })
    .optional()
    .catch(undefined),
  /**
   * The browsers whose data folder the person picked in the Open panel to
   * import from, by id: on macOS 27 the pick lets the app read the folder
   * from then on, so Import skips the panel for these.
   */
  browserFoldersPicked: z.array(z.string()).optional().catch(undefined),
  /**
   * This install's device id, which every chat record it writes is filed
   * under, and the SHA-256 of the machine's own id it was made on. Read as
   * plain strings and checked by `chooseDeviceId`, so a value this build
   * cannot use costs a new id rather than the rest of this file.
   */
  deviceId: z.string().optional(),
  hardwareId: z.string().optional(),
  /**
   * How the last recordings read on this computer went, and what became of
   * the offer to use the account for them (`dictation/account-offer.ts`):
   * when it was shown, and whether it was answered, there or in Settings.
   */
  dictationAccountOffer: z
    .object({
      isAnswered: z.boolean().optional(),
      recent: z.array(z.enum(["failed", "fine", "slow"])).optional(),
      shownAt: z.array(z.number()).optional(),
    })
    .optional()
    .catch(undefined),
  /**
   * What running each speech model here has shown (`EngineMemory`), and the
   * build and processor it was shown on.
   */
  dictationEngine: z
    .object({
      chipFailures: z.record(z.string(), z.number()).optional(),
      learnedOn: z.string(),
    })
    .optional()
    .catch(undefined),
  /**
   * The speech models (`SpeechModelId`) downloaded on this computer and not
   * removed by the person since. One whose file is gone, as when an update
   * pins another, is offered again before a recording is uploaded.
   */
  dictationModelsKept: z.array(z.string()).optional().catch(undefined),
  /** Not now, or Download, on the microphone's offer to dictate on this computer: not made again to someone signed in. */
  dictationOfferAnswered: z.boolean().optional().catch(undefined),
  /**
   * The version an install the person asked for was quitting to put in place,
   * for the next launch to say whether it did; see `checkRecentVersionBump`.
   */
  installRequested: z.object({ to: z.string() }).optional().catch(undefined),
  lastLaunchedVersion: z.string().optional(),
  lastUpdateCheck: z.number().optional(),
  /**
   * The page that opens when setup finishes (`lib/page-after-setup.ts`):
   * whether the download's name was read, which happens once, the code in it
   * until the website has said what it stands for, and the page.
   */
  pageAfterSetup: z
    .object({
      code: z.string().optional(),
      nameRead: z.boolean().optional(),
      page: z.object({ id: z.string(), token: z.string() }).optional(),
    })
    .optional()
    .catch(undefined),
  /**
   * What the Finder's placing left on disk under names of its own, for the
   * next launch to finish should a quit or crash come first; see
   * `lib/finder-placing/leftovers.ts`.
   */
  placingLeftovers: z
    .array(
      z.object({
        identity: z.object({ dev: z.number(), ino: z.string() }).nullable(),
        kind: z.enum(["staging", "undone"]),
        path: z.string(),
      }),
    )
    .optional()
    .catch(undefined),
  /**
   * The folders macOS guards that the person let a Files search into
   * (`lib/folder-asks.ts`), which searches from above them then go into.
   */
  searchedFolders: z.array(z.string()).optional().catch(undefined),
  /**
   * Setup's record as earlier builds kept it, once for the whole computer.
   * Carried into the default workspace's own state once and removed
   * (`lib/setup-state.ts`); setup's record is the workspace's now.
   */
  setup: SetupRecordSchema.optional().catch(undefined),
  /**
   * Set once a close or a quit first left the app running behind its menu
   * bar or tray icon with no window, which a notification said (`tray.ts`).
   */
  stillRunningNoticeShown: z.boolean().optional().catch(undefined),
  /**
   * Set once that notification has said how many scheduled chats run while
   * the app is open, which it says the first time any is scheduled here.
   */
  stillRunningScheduledNoticeShown: z.boolean().optional().catch(undefined),
  /**
   * The upgrade introductions (`shared/upgrade-intros.ts`) by id: `due`
   * from the launch that found the version before it older than the
   * introduction's, `seen` once the person went through it, so it never
   * shows again, a later downgrade and upgrade included.
   */
  upgradeIntros: z
    .record(z.string(), z.enum(["due", "seen"]))
    .optional()
    .catch(undefined),
});

export const getMachineState = defineStore(
  () => ({
    name: MACHINE_STATE_NAME,
    schema: MachineStateSchema,
  }),
  (store) => {
    // Settings shows when updates were last checked, read through
    // `preferences.get`.
    store.onDidChange("lastUpdateCheck", () => {
      publisher.publish("preferences.updated", null);
    });
  },
);

/** The browsers whose data folder the person picked to import from. */
export function readBrowserFoldersPicked(): string[] {
  return getMachineState().get("browserFoldersPicked") ?? [];
}

/** Notes, or forgets once a read of it fails, that a browser's folder was picked. */
export function setBrowserFolderPicked(browser: string, picked: boolean): void {
  const was = readBrowserFoldersPicked().filter((id) => id !== browser);
  getMachineState().set(
    "browserFoldersPicked",
    picked ? [...was, browser] : was,
  );
}

export function setLastUpdateCheck(): void {
  getMachineState().set("lastUpdateCheck", Date.now());
}

/**
 * Records that the app is quitting to install `to` because the person asked,
 * or forgets it when that install did not go ahead.
 */
export function recordInstallRequest(to: null | string): void {
  if (to === null) {
    getMachineState().delete("installRequested");
  } else {
    getMachineState().set("installRequested", { to });
  }
}

/**
 * Records an automatic restart about to install `to`, how the window is left,
 * and whether the restart happens in view, for the launch it ends in.
 */
export function recordAutomaticInstall({
  inView,
  now,
  to,
  view,
}: {
  inView: boolean;
  now: number;
  to: string;
  view: RelaunchView;
}): void {
  const store = getMachineState();
  const record = store.get("automaticRestart");
  store.set("automaticRestart", {
    attempts: nextAttempts({
      attempts: record?.attempts,
      current: app.getVersion(),
      to,
    }),
    lastAt: now,
    relaunch: { at: now, inView, view },
  });
}

/**
 * Counts an install of `to` the app starts with no window to bring back, as
 * setup's folder step does, among the automatic restart's attempts.
 */
export function recordInstallAttempt(to: string): void {
  const store = getMachineState();
  const record = store.get("automaticRestart");
  store.set("automaticRestart", {
    ...record,
    attempts: nextAttempts({
      attempts: record?.attempts,
      current: app.getVersion(),
      to,
    }),
  });
}

/** Forgets the window an automatic restart left, when the restart did not go. */
export function forgetRelaunchMarker(): void {
  const record = getMachineState().get("automaticRestart");
  if (record?.relaunch) {
    getMachineState().set("automaticRestart", {
      ...record,
      relaunch: undefined,
    });
  }
}

/** Attempts already made at `to` from the running version, and when the last restart went. */
export function readAutomaticRestart(to: string): {
  attempts: number;
  lastAt: number | undefined;
} {
  const record = getMachineState().get("automaticRestart");
  return {
    attempts: attemptsAt({
      attempts: record?.attempts,
      current: app.getVersion(),
      to,
    }),
    lastAt: record?.lastAt,
  };
}

/** The marker the restart before this launch left, left where it is. */
export function peekRelaunchMarker() {
  return getMachineState().get("automaticRestart")?.relaunch;
}
