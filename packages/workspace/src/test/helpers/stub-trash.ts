import fs from "node:fs/promises";

import { type WorkspaceTrash } from "../../lib/workspace-trash";

/** A Trash that takes a thing from where it was, as the system's does, with no way back. */
export const STUB_TRASH: WorkspaceTrash = {
  move: async (target) => {
    await fs.rm(target, { force: true, recursive: true });
    return null;
  },
  putBack: () => Promise.reject(new Error("Nothing here can be put back")),
};
