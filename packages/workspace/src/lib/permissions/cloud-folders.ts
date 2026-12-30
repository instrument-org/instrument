import { cloudServiceFolders } from "../chat/computer-places";
import { type Level } from "./places";
import { reachOf, readablePermissionSettings, rulesFor } from "./rules";

/** A folder a cloud service keeps in step on this computer, and what every chat may do in it. */
export interface CloudFolder {
  level: Level;
  name: string;
  path: string;
  /** The directory's service the folder is of, by its slug. */
  service: string;
}

/** The cloud services' folders here, each with the level Settings gives it. */
export async function cloudFolders(): Promise<CloudFolder[]> {
  const [folders, settings] = await Promise.all([
    cloudServiceFolders(),
    readablePermissionSettings(),
  ]);
  const rules = rulesFor({ settings });
  return folders.map((folder) => ({
    ...folder,
    level: reachOf(rules, folder.path, "read").level,
  }));
}
