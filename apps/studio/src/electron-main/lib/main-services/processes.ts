import { type ProcessesService } from "@instrument-org/workspace/workspace-host-protocol";

import {
  noteHostTreeSettled,
  noteHostTreeStarted,
} from "../host-process-trees";

/**
 * Main's side of the process trees the host starts, which main ends when
 * the run that started them ends (`host-process-trees.ts`).
 */
export function processesService(): ProcessesService {
  return {
    treeSettled: (tree) => {
      noteHostTreeSettled(tree);
    },
    treeStarted: (tree) => {
      noteHostTreeStarted(tree);
    },
  };
}
