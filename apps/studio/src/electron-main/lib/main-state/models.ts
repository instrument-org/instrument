import {
  type ModelsState,
  type MainStateSource,
} from "@instrument-org/workspace/electron";

/** Main's state of the model connections, routes and caches, as the host reads it (S4-models). */
export const modelsState: MainStateSource<ModelsState> = {
  changes: () => () => undefined,
  full: () => ({}),
};
