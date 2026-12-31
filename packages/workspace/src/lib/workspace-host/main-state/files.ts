import { realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  type CloudFacts,
  cloudServiceOf,
  googleDriveRootsHere,
  oneDriveDirsHere,
} from "../../cloud-service";
import { type HostFiles } from "../../host-files";
import { canonicalizeThroughMissing } from "../../host-path";
import { serviceOnDisk } from "../../sync-app-folders";
import { prepareDriveFacts } from "../../windows-drive-facts";

/**
 * The file functions main may leave out (off macOS, off Windows, in a build
 * without the Mac module), which the host then leaves out as well.
 */
type FileFunctionName =
  | "chooseFolder"
  | "driveNames"
  | "ensureOutputFolderIcon"
  | "finderEntries"
  | "isDataless"
  | "macAppAccess"
  | "macosPromptOnScreen"
  | "pathOfFileId"
  | "requestDownload"
  | "resolveAlias";

/**
 * Where the computer's cloud folders are, for the host's own cloud checks
 * (`cloudServiceOf`), and which of the file functions main has.
 */
export interface FilesState {
  files: {
    /**
     * What says which folders a cloud service syncs, each folder with its
     * links resolved, as main reads them; absent where main tells no folder
     * for a synced one. Google Drive's are asked for in the host, for the one
     * drive a path is on, and so is what is on the disk above it.
     */
    cloud?: Omit<
      CloudFacts,
      "googleDriveRoots" | "serviceOnDisk" | "syncsToICloud"
    > & {
      /** Whether iCloud syncs the Mac's Desktop and Documents folders. */
      syncsToICloud: Record<"Desktop" | "Documents", boolean>;
    };
    /** Whether main has each of the functions it may leave out. */
    has: Record<FileFunctionName, boolean>;
  };
}

/** A path with its links resolved as far as it exists, as main compares folders. */
function resolved(spelled: string): string {
  const absolute = path.resolve(spelled);
  return (
    canonicalizeThroughMissing(absolute, (existing) =>
      realpathSync.native(existing),
    ) ?? absolute
  );
}

function platformHere(): CloudFacts["platform"] {
  return process.platform === "win32" || process.platform === "darwin"
    ? process.platform
    : "linux";
}

/**
 * `FilesState` read from the services' own functions, as main or a test has
 * them: the cloud folders are this computer's, which `cloudServiceOf`
 * answers for, and whether iCloud syncs Desktop and Documents is that
 * function's answer for each.
 */
export function filesStateOf({ files }: { files: HostFiles }): FilesState {
  const home = os.homedir();
  const syncedToICloud = (folder: "Desktop" | "Documents") =>
    files.cloudServiceOf?.(path.join(home, folder)) === "icloud-drive";
  return {
    files: {
      ...(files.cloudServiceOf && {
        cloud: {
          home: resolved(home),
          oneDriveDirs: oneDriveDirsHere().map(resolved),
          platform: platformHere(),
          syncsToICloud: {
            Desktop: syncedToICloud("Desktop"),
            Documents: syncedToICloud("Documents"),
          },
        },
      }),
      has: {
        chooseFolder: files.chooseFolder !== undefined,
        driveNames: files.driveNames !== undefined,
        ensureOutputFolderIcon: files.ensureOutputFolderIcon !== undefined,
        finderEntries: files.finderEntries !== undefined,
        isDataless: files.isDataless !== undefined,
        macAppAccess: files.macAppAccess !== undefined,
        macosPromptOnScreen: files.macosPromptOnScreen !== undefined,
        pathOfFileId: files.pathOfFileId !== undefined,
        requestDownload: files.requestDownload !== undefined,
        resolveAlias: files.resolveAlias !== undefined,
      },
    },
  };
}

/**
 * The cloud service syncing the folder a path is in, answered in the host
 * from `state` as main answers it: the path with its links resolved, over
 * the cloud folders main read.
 */
export function cloudServiceFrom(state: {
  current(): FilesState;
}): NonNullable<HostFiles["cloudServiceOf"]> {
  prepareDriveFacts();
  return (file) => {
    const { cloud } = state.current().files;
    if (!cloud) {
      return undefined;
    }
    const at = resolved(file);
    return cloudServiceOf(at, {
      ...cloud,
      googleDriveRoots: googleDriveRootsHere([file, at], cloud.home).map(
        resolved,
      ),
      serviceOnDisk: (folder) =>
        serviceOnDisk([file, folder], { home: cloud.home }),
      syncsToICloud: (folder) => cloud.syncsToICloud[folder],
    });
  };
}
