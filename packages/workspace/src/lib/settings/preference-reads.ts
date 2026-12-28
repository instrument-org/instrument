import type { PersonChoice } from "../../types";
import type { AppSettings } from "../app-settings";
import type { SkillFeature } from "../skill-features";

/** The person's settings and choices, and the Developer flags, each read as it stands now. */
export interface PreferenceReads {
  /**
   * Whether one of the app's Developer flags is on now, read when a session
   * writes its skill catalog and when a skill loads (`skill-features.ts`),
   * and for tasks on the person's other computers (`computers.ts`). Absent,
   * every flag is off.
   */
  isFeatureOn?: (feature: SkillFeature | "other_computers") => boolean;
  /** The app's own settings, which `instrument settings` reads and sets beside the workspace's. Absent where no app is behind the workspace. */
  appSettings?: AppSettings;
  /** Whether the app may add the card asking how a chat went (`rating-card.ts`). */
  mayAskForRating: () => boolean;
  /**
   * Whether the person lets the agent offer to send the team a problem it
   * found in the app (`offer_feedback`).
   */
  mayOfferFeedback: () => PersonChoice;
  /**
   * Whether the person lets the chat's agent hear what they did in the app
   * (`lib/actions/`): the note on each message they type and
   * `instrument activity`.
   */
  mayShareActions: () => PersonChoice;
  /**
   * Whether the person keeps a history in the app: off, nothing they do
   * goes into the action log and no AI request into the activity log, as
   * the app's own history stops taking their pages and files.
   */
  mayKeepHistory: () => PersonChoice;
  /**
   * Whether the person chose to let native commands run with no sandbox on
   * this computer, where none can be made or none starts. Without it such a
   * command does not run. Asked for each command, since they may change it at
   * any time; the bash worker is sent the answer with the command.
   */
  programsWithoutSandbox?: () => PersonChoice;
  /**
   * The country this computer's region setting names, by its two-letter
   * code, read from the machine alone, which every session is told.
   * Undefined when the setting names none or the person keeps it from chats;
   * absent where no app is behind the workspace.
   */
  systemCountry?: () => string | undefined;
  /**
   * The person's languages as the in-app browser's `Accept-Language` gives
   * them, for the requests `web_fetch` makes. Undefined, or absent where no
   * app is behind the workspace, it asks for US English.
   */
  acceptLanguage?: () => string | undefined;
}
