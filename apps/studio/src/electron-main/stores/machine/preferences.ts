import { storeJson } from "@/electron-main/stores/store-json";
import { logger } from "@/electron-main/lib/electron-logger";
import { publisher } from "@/electron-main/rpc/publisher";
import { PlatformApiServerSchema } from "@/shared/platform-api-server";
import {
  DictationLanguageSchema,
  DictationMicrophoneSchema,
} from "@/shared/dictation";
import {
  NO_FAVORITE_CHANGES,
  FavoriteChangesSchema,
  moveFavorites,
  withFavoriteChanges,
} from "@/shared/favorite-places";
import Store, { flushStoreWrites } from "@/electron-main/stores/store";
import { createUnreadChoices } from "@/electron-main/stores/unread-choices";
import { updateJsonRecordSync } from "@instrument-org/workspace/launch";
import { type PersonChoice } from "@instrument-org/workspace/workspace-host-protocol";
import path from "node:path";
import { isEqual } from "radashi";
import { z } from "zod";

import { MACHINE_PREFERENCES_NAME } from "./names";

/**
 * What a person chose for this computer, whichever workspace is open: which
 * builds it updates to, whether error reports are sent without asking and
 * whether it is counted among the copies in use, what
 * the Files sidebar lists under Favorites, whose paths are this computer's, which platform API
 * server it talks to, and the microphone, language and sounds dictation uses.
 * Per-workspace choices are in `workspace/preferences.ts`.
 */
export const MachinePreferencesSchema = z.object({
  // Unset means the language is detected from the recording.
  dictationLanguage: DictationLanguageSchema.optional().catch(undefined),
  // Unset means the system's default input.
  dictationMicrophone: DictationMicrophoneSchema.optional().catch(undefined),
  // A short sound when dictation starts and when it stops.
  dictationSounds: z.boolean().catch(true).default(true),
  // Set in About. Off, an update the app finds waits for the person to
  // download it.
  downloadUpdatesAutomatically: z.boolean().catch(true).default(true),
  // Release channels are not exposed to the user and are used internally for testing
  releaseChannel: z
    .enum(["latest", "beta", "alpha"])
    .optional()
    .catch(undefined),
  // Set from a report's own checkbox, and turned off in Settings: crashes and
  // app errors are then sent without asking. Chats never are.
  sendErrorReportsAutomatically: z.boolean().catch(false),
  // Whether the agent may offer, on a card in a chat, to send the team a
  // problem it found in the app. Turned off from that card or in Settings.
  offerFeedback: z.boolean().catch(true).default(true),
  // Set in Settings › About. Off, the notices check leaves out the day's
  // usage flags, so this copy isn't counted among those in use. Each copy
  // installed is counted once, so it is this computer's, whichever workspace
  // is open.
  countActiveUsers: z.boolean().catch(true).default(true),
  // Whether the app keeps running behind its icon in the menu bar (the
  // system tray off the Mac) once its windows are gone: Cmd+Q on a Mac puts
  // them away, closing the last one leaves it running, and the icon's Quit
  // stops it. Turned off in Settings › General.
  keepRunning: z.boolean().catch(true).default(true),
  // Set once the person answered the offer under a scheduled chat's next run
  // to open the app at login, either way, so it is offered only once.
  openAtLoginOffered: z.boolean().catch(false).default(false),
  // Set when the app stopped opening at login as the workspace's last
  // scheduled chat went, so it opens at login again as one comes back.
  // Cleared when the person sets Open at login themselves.
  openAtLoginStopped: z.boolean().catch(false).default(false),
  // Set in Settings › Permissions where no sandbox can hold the programs the
  // agent runs: they run anyway, reaching any file the person can. Off, they
  // don't run. A choice about this computer, so it never travels with a
  // workspace.
  runProgramsWithoutSandbox: z.boolean().catch(false),
  favoriteChanges: FavoriteChangesSchema.catch(NO_FAVORITE_CHANGES),
  // Set once the Files sidebar has taken the pins the system's own file
  // manager shows (`adoptSystemSidebarOnce`), so it happens one time only.
  systemSidebarAdopted: z.boolean().catch(false),
  // Set in Settings in developer mode: the platform API server this computer
  // talks to. Unset is the build's own. Read once at startup
  // (`settlePlatformApiServer`), so a change takes a restart.
  platformApiServer: PlatformApiServerSchema.optional().catch(undefined),
});

type MachinePreferences = z.output<typeof MachinePreferencesSchema>;

let STORE: null | Store<MachinePreferences> = null;
const unread = createUnreadChoices<MachinePreferences>([
  "offerFeedback",
  "runProgramsWithoutSandbox",
]);

export const getMachinePreferences = (): Store<MachinePreferences> => {
  if (STORE === null) {
    const defaults = MachinePreferencesSchema.parse({});
    STORE = new Store<MachinePreferences>({
      defaults,
      deserialize: (value) => {
        const stored = storeJson(value);
        unread.noteStored(stored);
        const parsed = MachinePreferencesSchema.safeParse(
          withFavoriteChanges(stored),
        );

        if (parsed.success) {
          return parsed.data;
        }

        logger.error("Failed to parse machine preferences", parsed.error);
        unread.noteUnread();

        return defaults;
      },
      name: MACHINE_PREFERENCES_NAME,
    });

    STORE.onDidAnyChange((now, before) => {
      unread.noteChange(now, before);
      publisher.publish("preferences.updated", null);
    });
  }

  return STORE;
};

/** A switch the host acts on, as the person left it, or that its file could not be read. */
export function machineChoice(
  key: "offerFeedback" | "runProgramsWithoutSandbox",
): PersonChoice {
  return unread.choice(key, getMachinePreferences().get(key));
}

/**
 * Puts each of the person's Favorites where `where` says it is now, in the
 * file itself: run by a move at launch, which comes before the settings of an
 * earlier build are brought here and so before this store may be opened.
 */
export function rewriteFavorites(
  userDataDir: string,
  where: (hostPath: string) => string,
): string[] {
  flushStoreWrites();
  const file = path.join(userDataDir, `${MACHINE_PREFERENCES_NAME}.json`);
  const done: string[] = [];
  // oxlint-disable-next-line studio/no-sync-content-read -- userData is on local disk, and a move at launch is synchronous
  updateJsonRecordSync(file, (held) => {
    const stored = z
      .object({ favoriteChanges: FavoriteChangesSchema })
      .safeParse(withFavoriteChanges(held));
    if (!stored.success) {
      return undefined;
    }
    const { favoriteChanges } = stored.data;
    const moved = moveFavorites(favoriteChanges, where);
    if (isEqual(moved, favoriteChanges)) {
      return undefined;
    }
    done.push(`wrote Favorites where they went in ${file}`);
    return { favoriteChanges: moved };
  });
  return done;
}
