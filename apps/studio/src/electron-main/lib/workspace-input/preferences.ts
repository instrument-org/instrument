import { type WorkspaceInput } from "@instrument-org/workspace/electron";

import { agentSettings } from "@/electron-main/lib/agent-settings";
import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import {
  getWorkspaceFeatures,
  getWorkspacePreferences,
  keepsHistory,
} from "@/electron-main/stores/workspace/preferences";

/** The person's settings and the app's Developer flags. */
export function preferencesInput(): Pick<
  WorkspaceInput,
  | "appSettings"
  | "isFeatureOn"
  | "mayKeepHistory"
  | "mayScheduleChats"
  | "mayOfferFeedback"
  | "mayShareActions"
  | "mayScheduleChats"
  | "maySuggestNextMessage"
  | "programsWithoutSandbox"
> {
  return {
    appSettings: agentSettings,
    programsWithoutSandbox: getMachinePreferences().get(
      "runProgramsWithoutSandbox",
    ),
    isFeatureOn: (feature) => getWorkspaceFeatures()[feature] === true,
    mayOfferFeedback: () => getMachinePreferences().get("offerFeedback"),
    mayShareActions: () =>
      getWorkspacePreferences().get("shareActionsWithChats"),
    mayKeepHistory: keepsHistory,
    mayScheduleChats: () => getWorkspaceFeatures().scheduled_chats,
    maySuggestNextMessage: () =>
      getWorkspacePreferences().get("suggestNextMessage"),
    mayScheduleChats: () => getWorkspaceFeatures().scheduled_chats,
  };
}
