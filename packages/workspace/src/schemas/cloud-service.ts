import { z } from "zod";

/**
 * The cloud service that syncs a folder (`cloudServiceOf`): iCloud Drive
 * (Desktop and Documents when iCloud syncs them too), a service in the
 * Mac's cloud storage, on Windows OneDrive and the services with a folder
 * in the home folder (`HOME_CLOUD_FOLDERS`), or anywhere Dropbox, Nextcloud,
 * ownCloud and Syncthing (`serviceOnDisk`). `other` is a service the app has
 * no name for.
 */
export const CloudServiceSchema = z.enum([
  "icloud-drive",
  "dropbox",
  "google-drive",
  "onedrive",
  "box",
  "nextcloud",
  "owncloud",
  "syncthing",
  "other",
]);

export type CloudService = z.output<typeof CloudServiceSchema>;

/** Each service by the name people know it by. */
export const CLOUD_SERVICE_NAMES: Record<CloudService, string> = {
  box: "Box",
  dropbox: "Dropbox",
  "google-drive": "Google Drive",
  "icloud-drive": "iCloud Drive",
  nextcloud: "Nextcloud",
  onedrive: "OneDrive",
  other: "a synced cloud folder",
  owncloud: "ownCloud",
  syncthing: "Syncthing",
};

/**
 * The folders cloud services' desktop apps keep in the home folder, by the
 * name each app gives its own. iCloud Drive has one only on Windows.
 */
export const HOME_CLOUD_FOLDERS = [
  { name: "Dropbox", service: "dropbox" },
  { name: "Box", service: "box" },
  { name: "iCloudDrive", service: "icloud-drive" },
] as const satisfies { name: string; service: CloudService }[];
