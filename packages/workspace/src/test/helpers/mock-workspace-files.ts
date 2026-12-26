import fs from "node:fs/promises";
import path from "node:path";

import { MOCK_WORKSPACE_ROOT } from "./mock-workspace-root";

/**
 * Empties the mock workspace, then makes each folder with its files, named by
 * their paths in it. Every folder is one under `MOCK_WORKSPACE_ROOT`.
 */
export async function resetMockWorkspace(
  folders: Record<string, Record<string, Uint8Array | string>>,
) {
  // Again when a write the case before left going lands in it meanwhile.
  await fs.rm(MOCK_WORKSPACE_ROOT, {
    force: true,
    maxRetries: 5,
    recursive: true,
    retryDelay: 20,
  });
  for (const [folder, files] of Object.entries(folders)) {
    await fs.mkdir(folder, { recursive: true });
    for (const [name, content] of Object.entries(files)) {
      await fs.writeFile(path.join(folder, name), content);
    }
  }
}
