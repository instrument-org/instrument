// The stores every device of the workspace writes, one file for each device.
export { type SyncedDomain } from "../lib/synced-store/domains";
export { closeHeldStores, storeFolders } from "../lib/synced-store/held-stores";
export {
  isSyncedFileName,
  type SyncedOp,
  withUnknownFieldsOf,
} from "../lib/synced-store/synced-record";
export {
  openSyncedStore,
  storeFoldersInCopy,
  type SyncedStore,
  type SyncedStoreOptions,
} from "../lib/synced-store/synced-store";
