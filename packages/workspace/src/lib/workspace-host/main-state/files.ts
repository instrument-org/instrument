import { realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { type WorkspaceConfig } from "../../../types";
import {
  type CloudFacts,
  cloudServiceOf,
  oneDriveDirsHere,
} from "../../cloud-service";
import { canonicalizeThroughMissing } from "../../host-path";

/**
 * The config's file and Trash functions main may leave out (off macOS, off
 * Windows, in a build without the Mac module), which the host then leaves
 * out as well.
 */
type FileFunctionName =
  | "driveNames"
  | "ensureOutputFolderIcon"
  | "finderEntries"
  | "isDataless"
  | "isRefusedFile"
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
    /** Whether main's config has each of the functions it may leave out. */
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
 * `FilesState` read from a config's own functions, as main or a test has
 * it: the cloud folders are this computer's, which a config's
 * `cloudServiceOf` answers for, and whether iCloud syncs Desktop and
 * Documents is that function's answer for each.
 */
export function filesStateOf(
  config: Pick<WorkspaceConfig, "cloudServiceOf" | FileFunctionName>,
): FilesState {
  const home = os.homedir();
  const syncedToICloud = (folder: "Desktop" | "Documents") =>
    config.cloudServiceOf?.(path.join(home, folder)) === "icloud-drive";
  return {
    files: {
      ...(config.cloudServiceOf && {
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
        driveNames: config.driveNames !== undefined,
        ensureOutputFolderIcon: config.ensureOutputFolderIcon !== undefined,
        finderEntries: config.finderEntries !== undefined,
        isDataless: config.isDataless !== undefined,
        isRefusedFile: config.isRefusedFile !== undefined,
        macAppAccess: config.macAppAccess !== undefined,
        macosPromptOnScreen: config.macosPromptOnScreen !== undefined,
        putBackFromTrash: config.putBackFromTrash !== undefined,
        requestDownload: config.requestDownload !== undefined,
        resolveAlias: config.resolveAlias !== undefined,
        trashItemUndoably: config.trashItemUndoably !== undefined,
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
}): NonNullable<WorkspaceConfig["cloudServiceOf"]> {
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
