// The upgrades every process that starts the workspace makes to its folders
// and stores, in order, once its host is up: each step runs in the host, and
// what is the process's own (the drafts, the notices, the boot timings) is
// passed in. Apart from `./launch`, which the desktop app loads before its
// first window.
export { convertChatRecords } from "./lib/launch/convert-chat-records";
export {
  type LaunchUpgrades,
  upgradeWorkspace,
  upgradeWorkspaceStores,
} from "./lib/launch/upgrade-workspace";
