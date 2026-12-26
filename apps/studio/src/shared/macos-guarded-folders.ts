/* oxlint-disable studio/no-os-words -- folder names as they are on disk, never shown */
import { type Os } from "./os-conventions";

/**
 * The folders in the home folder where reading raises macOS's prompt, or its
 * notice that the app was kept out of other apps' data: Desktop, Documents,
 * Downloads, iCloud Drive, the Music and Photos libraries and other apps' files.
 */
export const MACOS_GUARDED_HOME_FOLDERS = [
  "Desktop",
  "Documents",
  "Downloads",
  "Library",
  "Library/Containers",
  "Library/Group Containers",
  "Library/Mobile Documents",
  "Movies",
  "Music",
  "Pictures",
] as const;

/**
 * Whether reading this very folder may put macOS's prompt up: a guarded folder
 * or a disk, reached from outside it. Inside one, the question has already been
 * answered by the listing on screen.
 */
export function macosAsksBeforeReading(
  hostPath: string,
  { home, os }: { home: string; os: Os },
): boolean {
  return (
    os === "mac" &&
    (MACOS_GUARDED_HOME_FOLDERS.some(
      (name) => hostPath === `${home}/${name}`,
    ) ||
      /^\/Volumes\/[^/]+$/.test(hostPath))
  );
}

/**
 * Whether a path is in a folder macOS guards, or on a disk, so that reading it
 * may put macOS's prompt up when nobody has answered for that folder. Told by
 * the names in the path alone, in any case, as the disk compares them.
 */
export function isInMacosGuardedFolder(
  hostPath: string,
  { home }: { home: string },
): boolean {
  const folded = `${hostPath.toLowerCase()}/`;
  return (
    folded.startsWith("/volumes/") ||
    MACOS_GUARDED_HOME_FOLDERS.some((name) =>
      folded.startsWith(`${home}/${name}/`.toLowerCase()),
    )
  );
}

/**
 * The folder to choose in the folder panel to open `hostPath` to this app: for
 * a sandboxed app's own container, the `Data` folder in it, which macOS
 * guards apart from the container around it.
 */
export function folderToChoose(hostPath: string): string {
  return /\/Library\/Containers\/[^/]+$/.test(hostPath)
    ? `${hostPath}/Data`
    : hostPath;
}

/**
 * Whether a file is in another app's container, where macOS may ask the person
 * to let this app into other apps' data before the system draws a thumbnail of
 * it, even of a file they dropped in, which plain reads may open.
 */
export function isInMacosAppContainer(hostPath: string): boolean {
  return /\/Library\/(?:Group )?Containers\//.test(hostPath);
}
