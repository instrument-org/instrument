import { createHash } from "node:crypto";
import path from "node:path";

import { runtimeLayout } from "./runtime-dir";
import { getWorkspaceConfig } from "./workspace-config";

/** Where a set of packages is installed for `pnpm dlx` outside the sandbox (`dlx-outside.ts`), a folder of the app's. */
export function dlxFolder(packages: readonly string[]): string {
  const key = createHash("sha256")
    .update(packages.toSorted().join("\n"))
    .digest("hex")
    .slice(0, 16);
  return path.join(
    runtimeLayout(getWorkspaceConfig().runtimeDir).caches,
    "dlx",
    key,
  );
}
