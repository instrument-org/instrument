import { agentSettings } from "@/electron-main/lib/agent-settings";
import { publisher } from "@/electron-main/rpc/publisher";
import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import {
  getWorkspaceFeatures,
  getWorkspacePreferences,
  keepsHistory,
  storedDefaultModel,
} from "@/electron-main/stores/workspace/preferences";
import { preferencesStateOf } from "@instrument-org/workspace/electron";
import {
  type MainStateSource,
  type PreferencesState,
} from "@instrument-org/workspace/workspace-host-protocol";
import { isEqual } from "radashi";

/** The person's settings and the Developer flags as main answers them now. */
function preferencesNow(): PreferencesState["preferences"] {
  return preferencesStateOf({
    appSettings: agentSettings,
    programsWithoutSandbox: getMachinePreferences().get(
      "runProgramsWithoutSandbox",
    ),
    isFeatureOn: (feature) => getWorkspaceFeatures()[feature] === true,
    mayOfferFeedback: () => getMachinePreferences().get("offerFeedback"),
    mayShareActions: () =>
      getWorkspacePreferences().get("shareActionsWithChats"),
    mayKeepHistory: keepsHistory,
    maySuggestNextMessage: () =>
      getWorkspacePreferences().get("suggestNextMessage"),
    storedDefaultModel,
  }).preferences;
}

/**
 * Main's state of the person's settings and the Developer flags, as the
 * host reads it: read again on each change to the preferences, and pushed
 * when it reads otherwise than it last did.
 */
export const preferencesState: MainStateSource<PreferencesState> = {
  changes: (push) => {
    let sent = preferencesNow();
    return publisher.subscribe("preferences.updated", () => {
      const preferences = preferencesNow();
      if (!isEqual(preferences, sent)) {
        sent = preferences;
        push({ preferences });
      }
    });
  },
  full: () => ({ preferences: preferencesNow() }),
};
