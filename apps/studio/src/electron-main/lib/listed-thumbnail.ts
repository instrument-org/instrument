import { withoutDataVolume } from "@instrument-org/workspace/host-path";
import { type Stats } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { isInMacosGuardedFolder } from "@/shared/macos-guarded-folders";

import {
  type Deps,
  fileThumbnail,
  fileThumbnailDeps,
  type Thumbnail,
  type ThumbnailSize,
  type ThumbnailTheme,
} from "./file-thumbnails";
import { getUserDataDir, getWorkspaceFolder } from "./get-workspace-folder";
import { resolveAlias } from "./mac-native";
import { isRefusedByName, isRefusedFile } from "./refused-files";

/**
 * The thumbnail a tab or a list draws of a file beside its name
 * (`?thumbnail=64&listed` on the file channel, `computer-files.ts`) and the
 * mtime it is of, or null where there is none to show.
 *
 * Being listed is not being asked for: a restored tab, a bookmark or a file an
 * agent named can be in a folder macOS has never asked the person about, and
 * no API says whether it has. So a Mac's file is looked at first by what never
 * asks ({@link lookOnMac}), and where reading it may put macOS's prompt up,
 * the picture is one the app already kept of this version of it, from when the
 * person saw it in Files or a chat. Nothing kept is no picture.
 */
export async function listedThumbnail(
  hostPath: string,
  size: ThumbnailSize,
  theme: ThumbnailTheme,
  deps: Deps = fileThumbnailDeps(),
): Promise<null | { drawn: Thumbnail; modifiedAt: number }> {
  if (isRefusedByName(hostPath)) {
    return null;
  }
  const look = await (
    process.platform === "darwin"
      ? lookOnMac(hostPath)
      : fs.stat(hostPath).then((stats) => ({ keptOnly: false, stats }))
  ).catch(() => null);
  // A guarded file is judged by its name alone, since following where it
  // really is reaches into its folder: no link leads to it, and a picture
  // kept of it passed this once.
  if (
    !look?.stats.isFile() ||
    (!look.keptOnly && (await isRefusedFile(hostPath)))
  ) {
    return null;
  }
  const drawn = await fileThumbnail(hostPath, size, deps, theme, {
    keptOnly: look.keptOnly,
  }).catch(() => null);
  return drawn && { drawn, modifiedAt: look.stats.mtimeMs };
}

/**
 * A file on a Mac, looked at only by `lstat`, which macOS answers without
 * asking the person, granted or not
 * (docs/findings/macos-folder-ask-holds-listings-not-writes.md), and whether
 * reading it, or having the system draw it, which asks for its folder, may put
 * the prompt up (`keptOnly`): it is in a folder macOS guards, on another disk
 * or a network volume, or an alias. The app's own folder and the open
 * workspace, which the app reads to run, are not asked about.
 *
 * Null for a path through a link, which can lead to any of those, and for a
 * file of a cloud service other than iCloud, where even a `stat` may wait on
 * macOS's approval (`workspace-files.ts`).
 */
async function lookOnMac(
  hostPath: string,
): Promise<null | { keptOnly: boolean; stats: Stats }> {
  const at = withoutDataVolume(path.resolve(hostPath));
  const ours = [getUserDataDir(), getWorkspaceFolder()].find((folder) =>
    at.startsWith(`${folder}/`),
  );
  if (ours === undefined && /\/Library\/CloudStorage\//i.test(at)) {
    return null;
  }
  let reached = ours ?? "/";
  let stats: Stats | undefined;
  for (const name of path.relative(reached, at).split("/")) {
    reached = path.join(reached, name);
    stats = await fs.lstat(reached);
    if (stats.isSymbolicLink()) {
      return null;
    }
  }
  if (!stats) {
    return null;
  }
  const home = os.homedir();
  const isGuarded =
    ours === undefined &&
    (isInMacosGuardedFolder(at, { home }) ||
      stats.dev !== (await fs.stat(home)).dev);
  return {
    keptOnly: isGuarded || (await resolveAlias(at)) !== undefined,
    stats,
  };
}
