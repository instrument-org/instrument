import { type WorkspaceConfig } from "../../../types";

/** The person's settings and the app's Developer flags as the host reads them synchronously (S6-prefs-credentials). */
export type PreferencesState = Record<never, never>;

/** `PreferencesState` read from a config's own functions, as main or a test has it. */
export function preferencesStateOf(_config: WorkspaceConfig): PreferencesState {
  return {};
}
