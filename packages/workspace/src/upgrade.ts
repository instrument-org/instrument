// What every process that starts the workspace does with what an earlier
// build left in it: the drafts moved in before the workspace starts, and the
// upgrades made once its host is up, in order, each step in the host, with
// what is the process's own (its log, its quit) passed in. Apart from
// `./launch`, which the desktop app loads before its first window. With them
// is settling the drafts whose send was cut off.
export {
  type LaunchUpgrades,
  upgradeWorkspace,
} from "./lib/launch/upgrade-workspace";
export { projectFoldersAdopted } from "./lib/chat/project-folders-file";
export { moveTopLevelDrafts } from "./lib/drafts/move-in";
export {
  type DraftToSettle,
  type SentDraftsSettled,
  settleSentDrafts,
} from "./lib/drafts/send";
export { upgradeLeftoversDir } from "./lib/upgrade-leftovers";
