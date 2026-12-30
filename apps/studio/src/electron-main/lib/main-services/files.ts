import { type FilesService } from "@instrument-org/workspace/workspace-host-protocol";

import { macAppAccess } from "@/electron-main/lib/mac-native";
import { pathOfFileIdHere } from "@/electron-main/lib/open-file-moves";
import { ensureOutputFolderIcon } from "@/electron-main/lib/output-folder-icon";
import { windowsDriveNames } from "@/electron-main/lib/windows-drives";

/** What the system says of the person's files and drives, and the Mac bridge to their apps. */
export function filesService(): FilesService {
  return {
    ...(process.platform === "win32" ? { driveNames: windowsDriveNames } : {}),
    ensureOutputFolderIcon,
    ...(process.platform === "darwin" ? { macAppAccess } : {}),
    ...(process.platform === "linux" ? {} : { pathOfFileId: pathOfFileIdHere }),
  };
}
