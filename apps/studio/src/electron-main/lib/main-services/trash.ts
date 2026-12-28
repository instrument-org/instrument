import { type TrashService } from "@instrument-org/workspace/workspace-host-protocol";

import {
  putBackJournaled,
  trashJournaled,
} from "@/electron-main/lib/trash-journaled";

/** Moving things to the Trash, and putting them back. */
export function trashService(): TrashService {
  return {
    move: (at) => trashJournaled(at, { onlyById: true }),
    putBack: putBackJournaled,
  };
}
