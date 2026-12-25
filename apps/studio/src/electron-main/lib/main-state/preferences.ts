import { preferencesInput } from "@/electron-main/lib/workspace-input/preferences";
import { publisher } from "@/electron-main/rpc/publisher";
import { preferencesStateOf } from "@instrument-org/workspace/electron";
import {
  type MainStateSource,
  type PreferencesState,
} from "@instrument-org/workspace/workspace-host-protocol";
import { isEqual } from "radashi";

/** The person's settings and the Developer flags as main's own config answers them now. */
function preferencesNow(): PreferencesState["preferences"] {
  return preferencesStateOf(preferencesInput()).preferences;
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
