import {
  type CredentialsState,
  type MainStateSource,
} from "@instrument-org/workspace/electron";

/** Main's state of the apps' sign-in addresses, as the host reads it (S6-prefs-credentials). */
export const credentialsState: MainStateSource<CredentialsState> = {
  changes: () => () => undefined,
  full: () => ({}),
};
