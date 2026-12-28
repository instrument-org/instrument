import { displayHostPath } from "@instrument-org/shared";

/** A path as the user should read it: from their home folder's own name when it is in it. */
export function displayPath(filePath: string): string {
  return displayHostPath(filePath, window.api.homeDir);
}

/** A folder's path as a chat path names one, with the separator after it (`isFolderPath`). */
export function asFolderPath(folderPath: string): string {
  return folderPath.endsWith("/") ? folderPath : `${folderPath}/`;
}
