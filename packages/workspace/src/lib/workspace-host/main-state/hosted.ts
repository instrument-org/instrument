import { type WorkspaceConfig } from "../../../types";

/** Which of the platform's hosted features are on, as the host reads them synchronously (S5-hosted). */
export type HostedState = Record<never, never>;

/** `HostedState` read from a config's own functions, as main or a test has it. */
export function hostedStateOf(_config: WorkspaceConfig): HostedState {
  return {};
}
