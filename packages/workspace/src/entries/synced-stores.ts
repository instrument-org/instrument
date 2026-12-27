// The stores every device of the workspace writes, one file for each device.
export { type SyncedDomain } from "../lib/synced-store/domains";
export {
  closeHeldStores,
  storeFolders,
  storeFoldersInCopy,
} from "../lib/synced-store/held-stores";
export {
  isSyncedFileName,
  type SyncedOp,
} from "../lib/synced-store/synced-record";
export {
  openSyncedStore,
  type SyncedStore,
  type SyncedStoreOptions,
} from "../lib/synced-store/synced-store";
