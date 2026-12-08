import path from "node:path";

import { kindOfDomain } from "../local-records/device-files";
import {
  closeRecordsCopies,
  onRecordsCopierInstalled,
  recordsCopyOf,
} from "../local-records/held-copies";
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

/**
 * One store per workspace, device and domain in this process, opened on
 * first use, with the devices folder it reads and writes.
 */
const stores = new Map<
  string,
  {
    /** The devices folder it reads and writes: the local copy's, or the workspace folder's. */
    devicesDir: string;
    /** The workspace's own devices folder. */
    folderDevicesDir: string;
    device: DeviceId;
    store: Promise<SyncedStore>;
  }
>();

/** Closes a held store once it has opened, and forgets it. */
function letGo(key: string): void {
  const held = stores.get(key);
  stores.delete(key);
  void held?.store.then(
    (store) => {
      store.close();
    },
    () => undefined,
  );
}

// A store opened before the copier (a launch upgrade) reads and writes the
// workspace folder itself: it goes, so the next caller opens the local copy.
onRecordsCopierInstalled((client) => {
  for (const [key, held] of stores) {
    if (
      held.device === client.device &&
      path.resolve(held.folderDevicesDir) === path.resolve(client.folderDir) &&
      path.resolve(held.devicesDir) !== path.resolve(client.localDir)
    ) {
      letGo(key);
    }
  }
});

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
    ? {
        copy: { kind: kindOfDomain(domain), records },
        devicesDir: records.localDir,
      }
    : { devicesDir: workspaceLayout(rootDir).devicesDir };
}

/**
 * The store of a domain, held open from its first use on, since a file has
 * one writer in the process. One held where its domain is no longer kept
 * (opened on the workspace folder before the copier was installed) is
 * closed, and the store is opened again where it is kept now.
 */
export function heldStore(
  domain: SyncedDomain,
  { device, rootDir }: WorkspacePlace = runningPlace(),
): Promise<SyncedStore> {
  const folderDevicesDir = workspaceLayout(rootDir).devicesDir;
  const key = `${path.resolve(folderDevicesDir)}\0${device}\0${domain}`;
  const folders = storeFolders(domain, { device, rootDir });
  const held = stores.get(key);
  if (
    held &&
    path.resolve(held.devicesDir) !== path.resolve(folders.devicesDir)
  ) {
    letGo(key);
  }
  let store = stores.get(key)?.store;
  if (!store) {
    store = openSyncedStore({
      ...folders,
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
    stores.set(key, {
      device,
      devicesDir: folders.devicesDir,
      folderDevicesDir,
      store,
    });
    // A store that failed to open is opened again by the next caller.
    store.catch(() => {
      if (stores.get(key)?.store === store) {
        stores.delete(key);
      }
    });
  }
  return store;
}

/** Stops every held store's watch and every local copy, and forgets them; for tests that start a workspace over. */
export async function closeHeldStores(): Promise<void> {
  const open = [...stores.values()].map((held) => held.store);
  stores.clear();
  closeRecordsCopies();
  for (const store of await Promise.allSettled(open)) {
    if (store.status === "fulfilled") {
      store.value.close();
    }
  }
}
