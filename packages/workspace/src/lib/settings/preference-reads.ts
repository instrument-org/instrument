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
  /**
   * Whether the person lets the agent offer to send the team a problem it
   * found in the app (`offer_feedback`). Absent, it may not.
   */
  mayOfferFeedback?: () => PersonChoice;
  /**
   * Whether the person lets the chat's agent hear what they did in the app
   * (`lib/actions/`): the note on each message they type and
   * `instrument activity`. Absent, it was not read.
   */
  mayShareActions?: () => PersonChoice;
  /**
   * Whether the person keeps a history in the app: off, nothing they do
   * goes into the action log and no AI request into the activity log, as
   * the app's own history stops taking their pages and files. Absent, none
   * is kept.
   */
  mayKeepHistory?: () => PersonChoice;
  /**
   * Whether the person chose to let native commands run with no sandbox on
   * this computer, where none can be made or none starts. Without it such a
   * command does not run. Asked for each command, since they may change it at
   * any time; the bash worker is sent the answer with the command.
   */
  programsWithoutSandbox?: () => PersonChoice;
}
