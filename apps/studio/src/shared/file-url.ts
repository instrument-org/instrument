import { isWindowsPath } from "@instrument-org/shared";

/**
 * A file on the computer as a page: the `file://` address a browser opens it
 * at, which is what the person's own browser would do with the file. A guest
 * loading one gets the browser's own semantics for a local file, relative
 * links included.
 *
 * Written per segment so the separators survive and a name's own characters
 * do not read as syntax. A Windows path's drive letter becomes the first
 * segment, `file:///C:/Users/...`, which is how Chromium spells one, and a
 * share's server becomes the host, `file://server/share/...`. A backslash
 * separates only in a Windows path (a drive's or a share's); on a Mac or
 * Linux it is a letter a name may hold.
 */
export function fileUrlOf(hostPath: string): string {
  const share = /^\\\\([^/\\]+)(.*)$/s.exec(hostPath);
  const encoded = (share ? (share[2] ?? "") : hostPath)
    .split(isWindowsPath(hostPath) ? /[/\\]/ : "/")
    .filter((segment, index) => index === 0 || segment !== "")
    .map(encodeURIComponent)
    .join("/");
  return `file://${share?.[1] ?? ""}${encoded.startsWith("/") ? "" : "/"}${encoded}`;
}

/**
 * The path on the computer behind a `file://` address: a share's from the
 * address's host (`\\server\share\...`), and a drive's with the separator at
 * its top (`C:\`). Nothing for any other kind of address.
 */
export function hostPathOfFileUrl(url: string | undefined): string | undefined {
  if (!url || !/^file:/i.test(url)) {
    return;
  }
  let parsed: URL;
  let pathname: string;
  try {
    parsed = new URL(url);
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    return;
  }
  if (parsed.host !== "" && parsed.host !== "localhost") {
    return `\\\\${parsed.host}${pathname.replaceAll("/", "\\")}`;
  }
  // The leading slash the URL form put in front of a drive letter.
  const drive = /^\/([a-z]:)(\/.*)?$/i.exec(pathname);
  if (drive) {
    return `${drive[1] ?? ""}${(drive[2] ?? "/").replaceAll("/", "\\")}`;
  }
  return pathname;
}

/**
 * A path or a `file://` address with what it names put where `where` says
 * that is now: a folder's separator at the end and an address's place in its
 * page (`?frame=2`, `#part`) are kept. One naming nothing `where` moves is
 * answered as it was.
 */
export function movedHostAddress(
  address: string,
  where: (hostPath: string) => string,
): string {
  const isUrl = /^file:/i.test(address);
  const hostPath = isUrl ? hostPathOfFileUrl(address) : address;
  if (hostPath === undefined) {
    return address;
  }
  const bare = hostPath.replace(
    isWindowsPath(hostPath) ? /[/\\]+$/ : /\/+$/,
    "",
  );
  const moved = bare === "" ? bare : where(bare);
  if (moved === bare) {
    return address;
  }
  if (!isUrl) {
    return `${moved}${hostPath.slice(bare.length)}`;
  }
  const { hash, search } = new URL(address);
  return `${fileUrlOf(moved)}${bare === hostPath ? "" : "/"}${search}${hash}`;
}
