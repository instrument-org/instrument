import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Whether an event of a watch on `dir` says the folder itself is gone. On
 * Windows an `fs.watch`, recursive or not, whose folder is deleted never errors: it
 * reports the folder's own absolute path (`\\?\D:\...\devices`) as the name
 * that changed, hundreds of thousands of times a second, until it is closed.
 * A real change is named relative to the folder.
 */
export function watchedFolderGone(
  dir: string,
  filename: null | string,
): boolean {
  return filename !== null && path.isAbsolute(filename) && !existsSync(dir);
}
