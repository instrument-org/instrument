import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
const xattr = (args: string[]) =>
  run("/usr/bin/xattr", args, { timeout: 2000 });

/**
 * What a person gives a file in Finder: its tags, its comment, and the
 * Finder's own record of it (a tag's color, whether its extension is hidden).
 * No other attribute is copied: a download's quarantine mark, `provenance`
 * and a sync service's own describe the file they are on.
 */
const FINDER_ATTRIBUTES = [
  "com.apple.metadata:_kMDItemUserTags",
  "com.apple.metadata:kMDItemFinderComment",
  "com.apple.FinderInfo",
];

/**
 * Gives a new file that is about to replace another the other's Finder tags,
 * comment and creation date, on a Mac. A detail that can't be read or written
 * is left out, since the file's contents matter more.
 */
export async function copyFinderDetails(
  from: string,
  to: string,
): Promise<void> {
  if (process.platform !== "darwin") {
    return;
  }
  try {
    const { stdout } = await xattr([from]);
    const names = new Set(stdout.split("\n"));
    for (const name of FINDER_ATTRIBUTES) {
      if (names.has(name)) {
        // As hex, since a tag's value is a binary property list.
        const value = await xattr(["-px", name, from]);
        await xattr(["-wx", name, value.stdout, to]);
      }
    }
  } catch {
    // A disk that keeps no attributes.
  }
  try {
    // A Mac moves a file's creation date back to a modified date set before it.
    const { birthtime } = await fs.stat(from);
    await fs.utimes(to, birthtime, birthtime);
    const now = new Date();
    await fs.utimes(to, now, now);
  } catch {
    // The dates of the new file stand.
  }
}
