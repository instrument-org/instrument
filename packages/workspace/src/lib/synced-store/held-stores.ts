import path from "node:path";

import { kindOfDomain } from "../local-records/device-files";
import {
  closeRecordsCopies,
  recordsCopyOf,
} from "../local-records/held-copies";
import { type DevicesCopy } from "../local-records/records-copy";
import { type DeviceId } from "../records/device-id";
import { getWorkspaceConfig } from "../workspace-config";
import { workspaceLayout } from "../workspace-layout";
import { type SyncedDomain } from "./domains";
import {
  openSyncedStore,
  type SyncedStore,
  type SyncedStoreOptions,
} from "./synced-store";

/** A workspace, and the device this process writes it as. */
export interface WorkspacePlace {
  device: DeviceId;
  rootDir: string;
}

/** One store per workspace, device and domain in this process, opened on first use. */
const stores = new Map<string, Promise<SyncedStore>>();

/** Whether the workspace's host process holds its stores (`refuseHeldStoresHere`). */
let heldInHost = false;

/**
 * Said by main where the workspace runs in its host process, which then
 * holds every store of the workspace: one held here as well would be a
 * second writer of this device's file. Main's own stores open through
 * `openSyncedStore` and are untouched.
 */
export function refuseHeldStoresHere(): void {
  heldInHost = true;
}

/**
 * The workspace this process runs. A launch step that runs before the
 * workspace is up names its own.
 */
export function runningPlace(): WorkspacePlace {
  const { deviceId, rootDir } = getWorkspaceConfig();
  return { device: deviceId, rootDir };
}

/**
 * Where a store of the workspace reads and writes, for `openSyncedStore`:
 * the local copy of its devices folder, which sends to and takes in from
 * the workspace folder (`local-records/`). A workspace this process does
 * not run has no local copy here, and is read where it is.
 */
export function storeFolders(
  domain: SyncedDomain,
  { device, rootDir }: WorkspacePlace,
): Pick<SyncedStoreOptions, "copy" | "devicesDir"> {
  const records = recordsCopyOf({ device, rootDir });
  return records
    ? storeFoldersInCopy(domain, records)
    : { devicesDir: workspaceLayout(rootDir).devicesDir };
}

/** Where a store reads and writes in the local copy `records` keeps of a devices folder. */
export function storeFoldersInCopy(
  domain: SyncedDomain,
  records: DevicesCopy,
): Pick<SyncedStoreOptions, "copy" | "devicesDir"> {
  return {
    copy: { kind: kindOfDomain(domain), records },
    devicesDir: records.localDir,
  };
}

/**
 * The store of a domain, held open from its first use on, since a file has
 * one writer in the process. Throws in main where the workspace runs in its
 * host process (`refuseHeldStoresHere`).
 */
export function heldStore(
  domain: SyncedDomain,
  place?: WorkspacePlace,
): Promise<SyncedStore> {
  if (heldInHost) {
    throw new Error(
      "The workspace's synced stores are held in its host process",
    );
  }
  const { device, rootDir } = place ?? runningPlace();
  const key = `${path.resolve(workspaceLayout(rootDir).devicesDir)}\0${device}\0${domain}`;
  let store = stores.get(key);
  if (!store) {
    store = openSyncedStore({
      ...storeFolders(domain, { device, rootDir }),
      device,
      domain,
      onError: (error) => {
        if (process.env.NODE_ENV !== "test") {
          console.warn(
            `Could not read another device's changes to the ${domain}`,
            error,
          );
        }
      },
    });
    stores.set(key, store);
    // A store that failed to open is opened again by the next caller.
    store.catch(() => {
      if (stores.get(key) === store) {
        stores.delete(key);
      }
    });
  }
  return store;
}

/** Stops every held store's watch and every local copy, and forgets them; for tests that start a workspace over. */
export async function closeHeldStores(): Promise<void> {
  const open = [...stores.values()];
  stores.clear();
  closeRecordsCopies();
  for (const store of await Promise.allSettled(open)) {
    if (store.status === "fulfilled") {
      store.value.close();
    }
  }
}
