import {
  type HostedState,
  type MainStateSource,
} from "@instrument-org/workspace/electron";

/** Main's state of the platform's hosted features, as the host reads it (S5-hosted). */
export const hostedState: MainStateSource<HostedState> = {
  changes: () => () => undefined,
  full: () => ({}),
};
