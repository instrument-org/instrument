import { type WorkspaceConfig } from "../../../types";

/** What main knows of the model connections that the host reads synchronously (S4-models). */
export type ModelsState = Record<never, never>;

/** `ModelsState` read from a config's own functions, as main or a test has it. */
export function modelsStateOf(_config: WorkspaceConfig): ModelsState {
  return {};
}
