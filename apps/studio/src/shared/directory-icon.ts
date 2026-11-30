import { APP_PROTOCOL } from "@instrument-org/shared";

/**
 * Where the directory's bundled icons are served (`directory-icons.ts` in the
 * main process): a service's mark, drawn as its site's favicon would be.
 */
export const DIRECTORY_ICON_HOST = "directory-icon";

export function directoryIconUrl(fileName: string): string {
  return `${APP_PROTOCOL}://${DIRECTORY_ICON_HOST}/${fileName}`;
}
