import {
  type FilesState,
  type MainStateSource,
} from "@instrument-org/workspace/electron";

/** Main's state of where the computer's cloud folders are, as the host reads it (S7-files-trash). */
export const filesState: MainStateSource<FilesState> = {
  changes: () => () => undefined,
  full: () => ({}),
};
