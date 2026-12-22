import { rowTable } from "../crossing";

/** A process tree run `run` of the host started under `pid`. */
export interface HostTree {
  pid: number;
  run: number;
}

/**
 * The process trees the host starts, which main ends when the run that
 * started them ends: a host that dies reaps nothing it started. The shells'
 * own trees reach main from the shells, which main forked.
 */
export interface ProcessesService {
  /** The tree's leader has settled, so main leaves the tree alone from now on. */
  treeSettled(tree: HostTree): void;
  /** A tree started, which main ends when its run ends unless it settles first. */
  treeStarted(tree: HostTree): void;
}

/** How each of the processes service's functions crosses. */
export const processesRows = rowTable<ProcessesService>()({
  treeSettled: "notice",
  treeStarted: "notice",
});
