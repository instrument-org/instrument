import { type WorkspaceConfig } from "../../../types";

/** Where the computer's cloud folders are, for the host's own cloud checks (S7-files-trash). */
export type FilesState = Record<never, never>;

/** `FilesState` read from a config's own functions, as main or a test has it. */
export function filesStateOf(_config: WorkspaceConfig): FilesState {
  return {};
}
