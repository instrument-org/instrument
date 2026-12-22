import {
  type ProcessesService,
  notServedYet,
} from "@instrument-org/workspace/electron";

/** Main's side of the process trees main ends when a run ends (K3-trees). */
export function processesService(): ProcessesService {
  return {
    treeStarted: notServedYet("processes.treeStarted"),
  };
}
