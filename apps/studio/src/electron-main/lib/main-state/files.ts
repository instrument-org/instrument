import { CLOUD_FILE_CHECKS } from "@/electron-main/lib/dataless";
import {
  finderEntries,
  macosPromptOnScreen,
  requestDownload,
  resolveAlias,
} from "@/electron-main/lib/mac-native";
import { filesService } from "@/electron-main/lib/main-services/files";
import { trashService } from "@/electron-main/lib/main-services/trash";
import { filesStateOf } from "@instrument-org/workspace/workspace-host-main";
import {
  type FilesState,
  type MainStateSource,
} from "@instrument-org/workspace/workspace-host-protocol";

/**
 * Main's state of where the computer's cloud folders are and which of the
 * file and Trash functions main has, as the host reads it: those main
 * serves, and those the host answers itself as main does, from this state,
 * the Mac's module and the launcher main names. None of it changes while
 * main runs: the folders come from the environment and the home folder,
 * and the Finder's iCloud setting is read once a launch.
 */
export const filesState: MainStateSource<FilesState> = {
  changes: () => () => undefined,
  full: () =>
    filesStateOf({
      files: {
        ...filesService(),
        finderEntries,
        resolveAlias,
        ...(process.platform === "darwin" ? { macosPromptOnScreen } : {}),
        requestDownload,
        ...CLOUD_FILE_CHECKS,
      },
      trash: trashService(),
    }),
};
