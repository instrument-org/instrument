import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * The one folder on this computer for what the app can always rebuild,
 * shared by every workspace on it (`runtimeLayout` names what is inside).
 */
export function getRuntimeDir(): string {
  return path.join(app.getPath("userData"), "runtime");
}

/**
 * Where builds before the runtime folder kept what it holds, at the root of
 * userData: the `bin` links, uv's Pythons and caches, and the prepared
 * skills with the copies a crash left beside them.
 */
const FORMER_RUNTIME_ENTRY =
  /^(?:bin|uv|skills(?:\.(?:preparing|previous)-\d+)?)$/;

/**
 * Deletes what the runtime folder replaced at the root of `userDataDir`, and
 * the Darkline that builds before it shipped in the app downloaded into the
 * runtime folder. Nothing is carried over, since the app has its own Darkline
 * and the rest is made again on use: the managed Python and the caches by
 * downloading them again.
 */
export async function removeFormerRuntime(
  userDataDir = app.getPath("userData"),
): Promise<void> {
  const entries = await fs.readdir(userDataDir).catch(() => []);
  await Promise.all(
    [
      ...entries.filter((entry) => FORMER_RUNTIME_ENTRY.test(entry)),
      path.join("runtime", "darkline"),
    ].map((entry) =>
      fs.rm(path.join(userDataDir, entry), { force: true, recursive: true }),
    ),
  );
}
