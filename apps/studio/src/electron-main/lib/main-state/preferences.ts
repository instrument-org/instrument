import {
  type PreferencesState,
  type MainStateSource,
} from "@instrument-org/workspace/electron";

/** Main's state of the person's settings and the Developer flags, as the host reads it (S6-prefs-credentials). */
export const preferencesState: MainStateSource<PreferencesState> = {
  changes: () => () => undefined,
  full: () => ({}),
};
