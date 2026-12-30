import fs from "node:fs";
import ms from "ms";
import { watchedFolderGone } from "../watched-folder-gone";
import { type Watcher, watch } from "../watcher-worker/client";
import { realClearTimeout, realSetTimeout } from "./real-timers";

const WATCH_SETTLE_MS = ms("1 second");

/**
 * Watches a folder and everything under it, telling which groups (the
 * folders at its top: a device's, a chat's) changed, a burst at a time. A
 * folder that cannot be watched is left to the copy's pass over the local
 * copy and its looks at the workspace folder, and so is one not there that
 * is not to be made (`makes`). A file `passesOver` names changes nothing.
 * Answers the stop.
 */
export function watchGroups(
  dir: string,
  onGroups: (groups: ReadonlySet<string>) => void,
  {
    makes = true,
    passesOver = () => false,
  }: { makes?: boolean; passesOver?: (name: string) => boolean } = {},
): () => void {
  let waiting = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let watcher: Watcher | undefined;
  try {
    if (makes) {
      fs.mkdirSync(dir, { recursive: true });
    }
    watcher = watch(dir, { recursive: true }, (_event, filename) => {
      if (watchedFolderGone(dir, filename)) {
        // Left to the timer, as a folder that cannot be watched is.
        watcher?.close();
        return;
      }
      const [group, ...file] = filename?.toString().split(/[\\/]/) ?? [];
      if (!group || passesOver(file.join("/"))) {
        return;
      }
      waiting.add(group);
      timer ??= realSetTimeout(() => {
        timer = undefined;
        const groups = waiting;
        waiting = new Set();
        onGroups(groups);
      }, WATCH_SETTLE_MS);
      timer.unref();
    });
    watcher.on("error", () => undefined);
    // The process lives as long as what it runs: the copier's channel, a
    // script's own work.
    watcher.unref();
  } catch {
    // Left to the timer.
  }
  return () => {
    realClearTimeout(timer);
    watcher?.close();
  };
}
