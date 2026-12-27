// Main's side of the workspace's host process: what it serves the host, the
// state it sends, the errors that cross, and the guards that keep the
// workspace from running in main. The messages' types are in
// `./workspace-host-protocol`.
export { type AppSetting, type AppSettings } from "../lib/app-settings";
export {
  fromWireError,
  type FromWorker,
  GRANTED_PORT_ARGUMENT,
  type ShellPortGrant,
  type ToWorker,
} from "../lib/bash-worker/protocol";
export { setOutputFolderHere } from "../lib/chat/output-folder";
export {
  chatRecords,
  refuseChatRecordsHere,
} from "../lib/records/chat-records";
export { refuseHeldStoresHere } from "../lib/synced-store/held-stores";
export { type WorkspaceInput } from "../lib/workspace";
export { refuseWorkspaceConfigHere } from "../lib/workspace-config";
export { rowBeingAnswered } from "../lib/workspace-host/crossing";
export { stampInboxSeq } from "../lib/workspace-host/inbox-barrier";
export { serveMain } from "../lib/workspace-host/main-contract";
export { browserStateOf } from "../lib/workspace-host/main-state/browser";
export { filesStateOf } from "../lib/workspace-host/main-state/files";
export { hostedStateOf } from "../lib/workspace-host/main-state/hosted";
export { modelsStateOf } from "../lib/workspace-host/main-state/models";
export { preferencesStateOf } from "../lib/workspace-host/main-state/preferences";
export { timeZoneStateOf } from "../lib/workspace-host/main-state/time-zone";
export { applyMapChanges } from "../lib/workspace-host/map-changes";
export {
  rethrowWireErrors,
  throwWireErrors,
} from "../lib/workspace-host/wire-error";
export { WorkspaceNotStartedError } from "../lib/workspace-not-started-error";
export { refuseWorkspacePlacesHere } from "../lib/workspace-places";
