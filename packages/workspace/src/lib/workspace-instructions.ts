import path from "node:path";

import { PROJECT_FILE_NAME } from "../constants";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { readInstructionsFile } from "./instructions-file";
import { instructionsInContext } from "./instructions-in-context";
import { getWorkspaceConfig } from "./workspace-config";
import { isWorkspaceThere } from "./workspace-files";
import { shellPath } from "./workspace-fs-layout";
import { report } from "./reporter";

/**
 * Only the workspace root's instructions apply to every chat and task: its
 * AGENTS.md, or its CLAUDE.md where it has none. Their bounded contents
 * travel on each new message so edits, removal, forks, and rollover are
 * interpreted from the snapshot rather than live disk reads. A file a cloud
 * service hasn't brought down yet is not waited for: the part says so
 * (`notAtHand`), and the model is told it wasn't read. Nothing where the
 * workspace itself is away, which says nothing of what its file says.
 */
export async function readWorkspaceInstructions(): Promise<
  SessionMessageDataPart.WorkspaceInstructionsDataPart | undefined
> {
  const config = getWorkspaceConfig();
  try {
    const found = await readInstructionsFile(config.rootDir);
    if (found === undefined) {
      if (!(await isWorkspaceThere(config.rootDir))) {
        return undefined;
      }
      return { file: shellPath(path.join(config.rootDir, PROJECT_FILE_NAME)) };
    }
    const file = shellPath(found.file);
    if ("notAtHand" in found) {
      return { file, notAtHand: true };
    }
    const instructions = instructionsInContext({
      file,
      instructions: found.text,
    });
    return { file, ...(instructions ? { instructions } : {}) };
  } catch (error) {
    // Failure to read is not evidence that earlier instructions were removed.
    report(error);
    return undefined;
  }
}
