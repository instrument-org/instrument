import { realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  type CloudFacts,
  cloudServiceOf,
  oneDriveDirsHere,
} from "../../cloud-service";
import { type HostFiles } from "../../host-files";
import { canonicalizeThroughMissing } from "../../host-path";
import { type WorkspaceTrash } from "../../workspace-trash";

/**
 * The file and Trash functions main may leave out (off macOS, off
 * Windows, in a build without the Mac module), which the host then leaves
 * out as well.
 */
type FileFunctionName =
  | "driveNames"
  | "ensureOutputFolderIcon"
  | "finderEntries"
  | "isDataless"
  | "macAppAccess"
  | "macosPromptOnScreen"
  | "putBackFromTrash"
  | "requestDownload"
  | "resolveAlias"
  | "trashItemUndoably";

/**
 * Where the computer's cloud folders are, for the host's own cloud checks
 * (`cloudServiceOf`), and which of the file and Trash functions main has.
 */
export interface FilesState {
  files: {
    /**
     * What says which folders a cloud service syncs, each folder with its
     * links resolved, as main reads them; absent where main tells no folder
     * for a synced one.
     */
    cloud?: Omit<CloudFacts, "syncsToICloud"> & {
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
export function filesStateOf({
  files,
  trash,
}: {
  files: HostFiles;
  trash: Partial<WorkspaceTrash>;
}): FilesState {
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
        driveNames: files.driveNames !== undefined,
        ensureOutputFolderIcon: files.ensureOutputFolderIcon !== undefined,
        finderEntries: files.finderEntries !== undefined,
        isDataless: files.isDataless !== undefined,
        macAppAccess: files.macAppAccess !== undefined,
        macosPromptOnScreen: files.macosPromptOnScreen !== undefined,
        putBackFromTrash: trash.putBackFromTrash !== undefined,
        requestDownload: files.requestDownload !== undefined,
        resolveAlias: files.resolveAlias !== undefined,
        trashItemUndoably: trash.trashItemUndoably !== undefined,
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
  return (file) => {
    const { cloud } = state.current().files;
    if (!cloud) {
      return undefined;
    }
    return cloudServiceOf(resolved(file), {
      ...cloud,
      syncsToICloud: (folder) => cloud.syncsToICloud[folder],
    });
  };
}
