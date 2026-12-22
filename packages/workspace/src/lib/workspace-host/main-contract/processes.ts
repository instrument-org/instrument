import { rowTable } from "./rows";

/**
 * The process trees the host and its shells start, which main ends when
 * the run that started them ends (K3-trees).
 */
export interface ProcessesService {
  /** A tree started under `pid`, which main ends with the run unless it settles first. */
  treeStarted(tree: { pid: number }): void;
}

/** How each of the processes service's functions crosses (K3-trees). */
export const processesRows = rowTable<ProcessesService>()({
  treeStarted: "notice",
});
