import { APP_PROTOCOL } from "./constants";

/*
 * The addresses app icons and account pictures are drawn from, which any
 * side can write: each names the icon, and main reads its bytes when a
 * window loads the address (`app-icons.ts` in the main process). One whose
 * icon can't be had is answered with the icon at the address it carries as
 * `or`, and with nothing where it carries none.
 */

/** Where the directory's bundled icons are served: a service's mark, drawn as its site's favicon would be. */
export const DIRECTORY_ICON_HOST = "directory-icon";
export const OWN_APP_ICON_HOST = "own-app-icon";
export const MAC_APP_ICON_HOST = "mac-app-icon";
export const ACCOUNT_PICTURE_HOST = "account-picture";
export const PUBLIC_PICTURE_HOST = "public-picture";

/** The address of the icon at `path` on `host`, with what else names it. */
function iconUrl(
  host: string,
  path: string,
  params: Record<string, string | undefined> = {},
): string {
  const search = new URLSearchParams(
    Object.entries(params).flatMap(([name, value]) =>
      value ? [[name, value]] : [],
    ),
  ).toString();
  return `${APP_PROTOCOL}://${host}/${path}${search && `?${search}`}`;
}

export function directoryIconUrl(fileName: string): string {
  return iconUrl(DIRECTORY_ICON_HOST, fileName);
}

/** An app's own icon; `version` changes with its bytes (`pictureVersion` in the workspace). */
export function ownAppIconUrl({
  or,
  slug,
  version,
}: {
  or?: string | undefined;
  slug: string;
  version: string;
}): string {
  return iconUrl(OWN_APP_ICON_HOST, `${slug}/${version}`, { or });
}

/** An installed Mac app's icon; `style` changes as macOS restyles icons. */
export function macAppIconUrl({
  bundleId,
  or,
  style,
}: {
  bundleId: string;
  or?: string | undefined;
  style?: string | undefined;
}): string {
  return iconUrl(MAC_APP_ICON_HOST, encodeURIComponent(bundleId), {
    or,
    style,
  });
}

/** The picture a person gave the account an app is signed in to; `version` changes with its bytes. */
export function accountPictureUrl({
  slug,
  version,
}: {
  slug: string;
  version: string;
}): string {
  return iconUrl(ACCOUNT_PICTURE_HOST, `${slug}/${version}`);
}

/** The picture a service shows anyone at `address` for an account. */
export function publicPictureUrl(address: string): string {
  return iconUrl(PUBLIC_PICTURE_HOST, "", { address });
}
