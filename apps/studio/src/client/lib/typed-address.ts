import { targetOfAddress } from "@/shared/bookmark-address";
import { withoutWww, isInstrumentAddress } from "@instrument-org/shared";

import {
  defaultSchemeOf,
  isIntranetAddress,
  looksLikeHost,
  resolveUrlOrSearch,
} from "@/shared/resolve-url-or-search";

/**
 * An address typed words are: a page, with how a row names it, or one of the
 * app's own (`instrument://chat/<id>`), which a row names from what it opens.
 */
export type TypedAddress =
  | {
      /**
       * Why the words may be no address after all: a `host` with a dot in it
       * whose ending no site has (`node.js`, `foo.zzzzz`), or a `scheme` the
       * app's browser may not show (`ftp://`, `chrome://`). Absent for an
       * address a browser would go to without asking.
       */
      doubt?: "host" | "scheme";
      /**
       * Typed without a scheme and given `https`, so a load that fails is
       * tried again over `http` (`noteHttpsByDefault`).
       */
      httpsByDefault?: true;
      kind: "page";
      /** The address as a person reads it: host and path, no scheme, no `www.`, no trailing slash. */
      shown: string;
      url: string;
    }
  | { address: string; kind: "app" };

/**
 * The address typed words are, when the whole of them is one, read the same
 * way by every field that takes an address (the command menu, a tab's
 * address field, a new tab's box). One word that is:
 *
 * - an `instrument://` address, which is the app's own;
 * - an address with a scheme (`https://`, `file://`), as written; any scheme
 *   but `http`, `https` and `file` is in `doubt`;
 * - a host a browser would go to (a domain with a known ending, an IP,
 *   localhost, a host with a port), with or without a path, or one word
 *   followed by a slash (`go/foo`, `nas/`), over the scheme Chrome gives it
 *   (`defaultSchemeOf`): `http` for a host on this computer or the local
 *   network, `https` for a public one;
 * - a name with a dot in it and an ending no site has, over `http`, in
 *   `doubt`;
 * - `view-source:` before a web address of those, undoubted, which is the
 *   page's source. Never a file's, which would show the file outside the
 *   rules a `file:` page is kept to.
 *
 * `url` is the address as a browser loads it (`https://example.com/`).
 *
 * Each field decides what a doubted address is worth: it says what the words
 * are, never what Return does. Anything with a space in it, an email address
 * and a scheme without `//` (`mailto:`) is no address.
 */
export function typedAddress(words: string): TypedAddress | undefined {
  const word = words.trim();
  if (word === "" || /\s/.test(word)) {
    return undefined;
  }
  const source = /^view-source:/i.exec(word);
  if (source) {
    const page = typedAddress(word.slice(source[0].length));
    return page?.kind === "page" && !page.doubt && /^https?:/.test(page.url)
      ? {
          kind: "page",
          shown: `view-source:${page.shown}`,
          url: `view-source:${page.url}`,
        }
      : undefined;
  }
  if (isInstrumentAddress(word)) {
    return targetOfAddress(word) ? { address: word, kind: "app" } : undefined;
  }
  let url: string | undefined;
  let doubt: "host" | "scheme" | undefined;
  let httpsByDefault = false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(word)) {
    url = word;
    doubt = /^(?:https?|file):\/\//i.test(word) ? undefined : "scheme";
  } else if (!/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(word) && !word.includes("@")) {
    const authority = word.split(/[/?#]/, 1)[0] ?? word;
    if (looksLikeHost(authority) || isIntranetAddress(word)) {
      url = resolveUrlOrSearch(word);
      httpsByDefault = defaultSchemeOf(authority) === "https";
    } else if (/^[\w-]+(?:\.[\w-]+)+$/.test(authority)) {
      url = `http://${word}`;
      doubt = "host";
    }
  }
  if (url === undefined || !URL.canParse(url)) {
    return undefined;
  }
  const parsed = new URL(url);
  if (parsed.protocol === "file:") {
    return {
      kind: "page",
      shown: `${decodedPath(parsed.pathname)}${parsed.search}${parsed.hash}`,
      url: parsed.href,
    };
  }
  if (doubt === "scheme") {
    return { doubt, kind: "page", shown: word, url: parsed.href };
  }
  const path = parsed.pathname === "/" ? "" : parsed.pathname;
  const shown = `${withoutWww(parsed.host)}${path}${parsed.search}`.replace(
    /\/$/,
    "",
  );
  return {
    ...(doubt ? { doubt } : {}),
    ...(httpsByDefault ? { httpsByDefault: true } : {}),
    kind: "page",
    shown,
    url: parsed.href,
  };
}

/** A path as people read it, or as written while a `%` in it is half typed. */
function decodedPath(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}
