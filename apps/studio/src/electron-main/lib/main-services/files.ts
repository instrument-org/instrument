import { type FilesService } from "@instrument-org/workspace/workspace-host-protocol";

import { chooseFolder } from "@/electron-main/lib/folder-panel";
import { macAppAccess } from "@/electron-main/lib/mac-native";
import { pathOfFileIdHere } from "@/electron-main/lib/open-file-moves";
import { ensureOutputFolderIcon } from "@/electron-main/lib/output-folder-icon";
import { windowsDriveNames } from "@/electron-main/lib/windows-drives";
import { getCallingWindow } from "@/electron-main/windows/calling-window";
import { getForegroundWindow } from "@/electron-main/windows/foreground";

/** What the system says of the person's files and drives, and the Mac bridge to their apps. */
export function filesService(): FilesService {
  return {
    chooseFolder: ({ window, ...asked }) =>
      chooseFolder(
        window === undefined ? getForegroundWindow() : getCallingWindow(window),
        asked,
      ),
    ...(process.platform === "win32" ? { driveNames: windowsDriveNames } : {}),
    ensureOutputFolderIcon,
    ...(process.platform === "darwin" ? { macAppAccess } : {}),
    ...(process.platform === "linux" ? {} : { pathOfFileId: pathOfFileIdHere }),
  };
}
