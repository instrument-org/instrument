import { agentSettings } from "@/electron-main/lib/agent-settings";
import { mayAskForFeedback } from "@/electron-main/lib/feedback-question";
import { systemCountry } from "@/electron-main/lib/system-country";
import { preferredAcceptLanguage } from "@/electron-main/lib/user-agent";
import { publisher } from "@/electron-main/rpc/publisher";
import { machineChoice } from "@/electron-main/stores/machine/preferences";
import {
  getWorkspaceFeatures,
  workspaceChoice,
} from "@/electron-main/stores/workspace/preferences";
import { preferencesStateOf } from "@instrument-org/workspace/workspace-host-main";
import {
  type MainStateSource,
  type PreferencesState,
} from "@instrument-org/workspace/workspace-host-protocol";
import { isEqual } from "radashi";

import { whenSystemSettingsMayChange } from "./system-settings";

/** The person's settings and the Developer flags as main answers them now. */
function preferencesNow(): PreferencesState["preferences"] {
  return preferencesStateOf({
    appSettings: agentSettings,
    programsWithoutSandbox: () => machineChoice("runProgramsWithoutSandbox"),
    isFeatureOn: (feature) => getWorkspaceFeatures()[feature] === true,
    mayAskForRating: mayAskForFeedback,
    mayOfferFeedback: () => machineChoice("offerFeedback"),
    mayShareActions: () => workspaceChoice("shareActionsWithChats"),
    mayKeepHistory: () => workspaceChoice("keepHistory"),
    acceptLanguage: preferredAcceptLanguage,
    systemCountry: () =>
      workspaceChoice("shareRegionWithChats") === true
        ? systemCountry()
        : undefined,
  }).preferences;
}

/**
 * Main's state of the person's settings and the Developer flags, as the
 * host reads it: read again on each change to the preferences, and when the
 * system's region or languages may have changed, and pushed when it reads
 * otherwise than it last did.
 */
export const preferencesState: MainStateSource<PreferencesState> = {
  changes: (push) => {
    let sent = preferencesNow();
    const read = () => {
      const preferences = preferencesNow();
      if (!isEqual(preferences, sent)) {
        sent = preferences;
        push({ preferences });
      }
    };
    const stops = [
      publisher.subscribe("preferences.updated", read),
      whenSystemSettingsMayChange(read),
    ];
    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  },
  full: () => ({ preferences: preferencesNow() }),
};
