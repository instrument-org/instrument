import { hostPathOfFileUrl } from "@/client/lib/file-url";

/**
 * Two addresses are the same tab when they differ only by a trailing slash or
 * a fragment. A file's are compared by the path they name, since the address
 * a page reports and the one built from the path escape different characters
 * (`a&b.html` and `a%26b.html`).
 */
export function sameAddress(a: string | undefined, b: string): boolean {
  return a !== undefined && addressKey(a) === addressKey(b);
}

function addressKey(url: string) {
  const trimmed = url.replace(/#.*$/, "").replace(/\/+$/, "");
  const path = hostPathOfFileUrl(trimmed);
  return path === undefined
    ? trimmed
    : `file:${path}${/\?.*$/.exec(trimmed)?.[0] ?? ""}`;
}
