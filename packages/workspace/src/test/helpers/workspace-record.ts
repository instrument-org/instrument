import fs from "node:fs/promises";
import path from "node:path";

import { workspaceLayout } from "../../lib/workspace-layout";

/**
 * Writes the `workspace.json` the app keeps in every workspace, by which a
 * folder is told from one that is away (`isWorkspaceThere`).
 */
export async function writeWorkspaceRecord(rootDir: string): Promise<void> {
  const { identityFile } = workspaceLayout(rootDir);
  await fs.mkdir(path.dirname(identityFile), { recursive: true });
  await fs.writeFile(identityFile, "{}");
}
