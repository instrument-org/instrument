import { filesInput } from "@/electron-main/lib/workspace-input/files";
import { trashInput } from "@/electron-main/lib/workspace-input/trash";
import { filesStateOf } from "@instrument-org/workspace/electron";
import {
  type FilesState,
  type MainStateSource,
} from "@instrument-org/workspace/workspace-host-protocol";

/**
 * Main's state of where the computer's cloud folders are and which of the
 * file and Trash functions main has, as the host reads it. None of it
 * changes while main runs: the folders come from the environment and the
 * home folder, and the Finder's iCloud setting is read once a launch.
 */
export const filesState: MainStateSource<FilesState> = {
  changes: () => () => undefined,
  full: () => filesStateOf({ ...filesInput(), ...trashInput() }),
};
