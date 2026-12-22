import { type WorkspaceConfig } from "../../../types";

/** Which window and tab each chat works in, and the tabless pages, as the host reads them synchronously (S3-tab-host). */
export type TabHostState = Record<never, never>;

/** `TabHostState` read from a config's own functions, as main or a test has it. */
export function tabHostStateOf(_config: WorkspaceConfig): TabHostState {
  return {};
}
