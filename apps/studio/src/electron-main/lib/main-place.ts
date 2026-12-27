import { BROWSER_FOLDER_NAMES } from "@instrument-org/workspace/browser";
import { type DeviceId } from "@instrument-org/workspace/device";
import { type CopierClient } from "@instrument-org/workspace/local-records";
import {
  storeFoldersInCopy,
  type SyncedDomain,
  type SyncedStoreOptions,
} from "@instrument-org/workspace/synced-stores";
import path from "node:path";

import { workspaceBrowserDir } from "./get-workspace-folder";

/**
 * Where main's own records of the workspace are: the device it writes as,
 * the workspace's folder, and the copier that keeps the local copy of its
 * devices folder. Main's stores (device status, tab groups, bookmarks,
 * guides, onboarding, drafts) read and write through it, which does not
 * depend on the running workspace's config.
 */
export interface MainPlace {
  copier: CopierClient;
  device: DeviceId;
  rootDir: string;
}

let place: MainPlace | undefined;

/** Set once the records copier has started (`createWorkspaceActor`). */
export function setMainPlace(next: MainPlace): void {
  place = next;
}

function mainPlace(): MainPlace {
  if (!place) {
    throw new Error("Main's place was read before the records copier started");
  }
  return place;
}

/**
 * The local copy of the workspace's devices folder, with the copier that
 * sends this device's files from it.
 */
export function mainDevicesFolder(): {
  copy: CopierClient;
  devicesDir: string;
} {
  const { copier } = mainPlace();
  return { copy: copier, devicesDir: copier.localDir };
}

/** Where one of main's synced stores reads and writes, for `openSyncedStore`. */
export function mainStoreFolders(
  domain: SyncedDomain,
): Pick<SyncedStoreOptions, "copy" | "devicesDir"> {
  return storeFoldersInCopy(domain, mainPlace().copier);
}

/** The in-app browser's Chromium profile, in the workspace's machine folder. */
export function browserSessionDir(): string {
  return path.join(workspaceBrowserDir(), BROWSER_FOLDER_NAMES.session);
}
