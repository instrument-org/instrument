import { z } from "zod";

/**
 * The cloud service that syncs a folder (`cloudServiceOf`): iCloud Drive
 * (Desktop and Documents when iCloud syncs them too), a service in the
 * Mac's cloud storage, or OneDrive on Windows. `other` is a service the
 * app has no name for.
 */
export const CloudServiceSchema = z.enum([
  "icloud-drive",
  "dropbox",
  "google-drive",
  "onedrive",
  "box",
  "other",
]);

export type CloudService = z.output<typeof CloudServiceSchema>;

/** Each service by the name people know it by. */
export const CLOUD_SERVICE_NAMES: Record<CloudService, string> = {
  box: "Box",
  dropbox: "Dropbox",
  "google-drive": "Google Drive",
  "icloud-drive": "iCloud Drive",
  onedrive: "OneDrive",
  other: "a synced cloud folder",
};
