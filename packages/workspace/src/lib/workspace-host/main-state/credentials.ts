import { type WorkspaceConfig } from "../../../types";

/** The apps' sign-in addresses main builds, as the host reads them synchronously (S6-prefs-credentials). */
export type CredentialsState = Record<never, never>;

/** `CredentialsState` read from a config's own functions, as main or a test has it. */
export function credentialsStateOf(_config: WorkspaceConfig): CredentialsState {
  return {};
}
