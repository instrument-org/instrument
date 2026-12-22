import { type WorkspaceInput } from "@instrument-org/workspace/electron";

import { CLOUD_FILE_CHECKS } from "@/electron-main/lib/dataless";
import {
  finderEntries,
  macAppAccess,
  macosPromptOnScreen,
  requestDownload,
  resolveAlias,
} from "@/electron-main/lib/mac-native";
import { ensureOutputFolderIcon } from "@/electron-main/lib/output-folder-icon";
import { isRefusedFile } from "@/electron-main/lib/refused-files";
import { windowsDriveNames } from "@/electron-main/lib/windows-drives";

/** What the system says of the person's files and drives, and the Mac bridge to their apps. */
export function filesInput(): Pick<
  WorkspaceInput,
  | "cloudServiceOf"
  | "driveNames"
  | "ensureOutputFolderIcon"
  | "finderEntries"
  | "isDataless"
  | "isRefusedFile"
  | "macAppAccess"
  | "macosPromptOnScreen"
  | "requestDownload"
  | "resolveAlias"
> {
  return {
    ...(process.platform === "win32" ? { driveNames: windowsDriveNames } : {}),
    ensureOutputFolderIcon,
    finderEntries,
    resolveAlias,
    // Files refuses what the viewers' file channel refuses, by one rule.
    isRefusedFile: (hostPath) => isRefusedFile(hostPath),
    ...(process.platform === "darwin"
      ? { macAppAccess, macosPromptOnScreen }
      : {}),
    requestDownload,
    ...CLOUD_FILE_CHECKS,
  };
}
