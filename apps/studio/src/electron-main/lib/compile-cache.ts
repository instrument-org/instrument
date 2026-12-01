import { readdir, rm } from "node:fs/promises";
import path from "node:path";

/**
 * Where a build keeps V8's compiled code for the main process's modules: a
 * folder named for its version inside `Compile Cache` under userData. Node
 * never removes an entry and keys each by its module's path, which changes
 * with every build, so a folder per build is what tells one build's entries
 * from another's.
 */
export function compileCacheFolder(userData: string, version: string) {
  return path.join(userData, "Compile Cache", version);
}

/** Removes every build's compiled code, for a launch that keeps none. */
export async function removeCompileCache(userData: string) {
  await rm(path.join(userData, "Compile Cache"), {
    force: true,
    recursive: true,
  });
}

/** Removes every other build's compiled code from beside `folder`. */
export async function removeOtherBuildsCompileCache(folder: string) {
  const root = path.dirname(folder);
  const entries = await readdir(root).catch(() => []);
  await Promise.all(
    entries
      .filter((entry) => entry !== path.basename(folder))
      .map((entry) =>
        rm(path.join(root, entry), { force: true, recursive: true }),
      ),
  );
}
