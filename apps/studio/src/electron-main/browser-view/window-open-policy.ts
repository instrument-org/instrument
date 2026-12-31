import {
  filePathOfInstrumentLink,
  pathOfFileLink,
} from "@instrument-org/shared";
import {
  type BrowserWindowConstructorOptions,
  type HandlerDetails,
  type WindowOpenHandlerResponse,
} from "electron";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

// window.open shape policy for the browser guests. Sign-in popups ("Continue
// with Google" and friends) call window.open(url, name, "width=...,height=...")
// and finish by posting their result back to the opener; Chromium reports these
// as `new-window`. Denying them -- window.open then returns null with no window
// -- is what leaves such flows hanging, so allow real popups to http(s) URLs
// and empty ones the page sends somewhere next (`isBlankPopup`), and what a
// tab's script opens with no size (`isScriptTab`). A tab's page
// opens each as a tab of its own group (`adoptPopup` in manager.ts), keeping
// the opener channel; a window left of its own, as an extension's, opens them
// as child windows sized from their features, in the guest's locked-down,
// same-partition session. target=_blank links report `foreground-tab` or
// `background-tab` and get no window; `sameTabNavigationUrl` is what keeps
// those from being dead clicks. A popup that asks for no opener gets no window
// either (`asksForNoOpener`). `byScript` is whether the page's `window.open`
// asked, as its preload says (`script-opens.ts`).
export function guestWindowOpenHandler(
  details: HandlerDetails,
  { byScript = false }: { byScript?: boolean } = {},
): WindowOpenHandlerResponse {
  const webPopup =
    details.disposition === "new-window" &&
    !isWindowAsk(details) &&
    !asksForNoOpener(details) &&
    isHttpUrl(details.url);
  if (
    !webPopup &&
    !isBlankPopup(details, { byScript }) &&
    !(byScript && isScriptTab(details))
  ) {
    return { action: "deny" };
  }
  return {
    action: "allow",
    overrideBrowserWindowOptions: popupWindowOptions(details.features),
  };
}

// What a page's script opens in a tab (`window.open` with no size) or from a
// file the page made (`blob:`). It keeps its opener, so a sign-in there can
// answer the page that opened it.
function isScriptTab(details: HandlerDetails): boolean {
  return (
    (details.disposition === "foreground-tab" ||
      details.disposition === "new-window") &&
    !isWindowAsk(details) &&
    !asksForNoOpener(details) &&
    (isHttpUrl(details.url) || isBlobUrl(details.url))
  );
}

// A popup a page opens empty and then sends to its address or writes into
// itself: `window.open("", name, features)` followed by `popup.location =
// url`, which help chats and payment flows do to open the window inside the
// click and look the address up afterward. The page needs the window
// `window.open` returns to do either, so it opens as a popup whatever its
// disposition: a tab the app opens at an address cannot be handed back to
// the page. A link to an empty page keeps no opener, so it is none.
export function isBlankPopup(
  details: HandlerDetails,
  { byScript }: { byScript: boolean },
): boolean {
  return (
    (details.disposition === "new-window" ||
      (details.disposition === "foreground-tab" && byScript)) &&
    !isWindowAsk(details) &&
    !asksForNoOpener(details) &&
    (details.url === "" || details.url === "about:blank")
  );
}

export function isFileUrl(value: string): boolean {
  return value.startsWith("file:");
}

/**
 * The address a page's link is followed at in the browser: a link to a file
 * in the app's own scheme (`instrument://file/~/notes/a.html`) as the
 * `file://` address of the file it names, so a tab-open, a Shift-click and
 * the context menu treat it as the page's link to that file. Any other
 * address, and a path that is not absolute once `~` is read as home, as it
 * is.
 */
export function pageAddressOfLink(
  url: string,
  home = os.homedir(),
  hostPaths: typeof path = path,
): string {
  const linkPath = filePathOfInstrumentLink(url);
  if (linkPath === undefined) {
    return url;
  }
  const hostPath = pathOfFileLink(linkPath, home, hostPaths);
  return hostPaths.isAbsolute(hostPath)
    ? pathToFileURL(hostPaths.resolve(hostPath), {
        windows: hostPaths.sep === "\\",
      }).href
    : url;
}

// The one protocol test for anything the guest may be sent to by a link: an
// open the policy allows, an open it turns into a same-tab navigation, and the
// context menu's own "Open Link".
export function isHttpUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === "http:" || url.protocol === "https:";
}

// An open whose features cut the new page off from this one, as some share
// buttons do. The page gets null back either way, so it loses nothing by being
// denied and opened as a tab by address. Allowing it would let a page end the
// app: Chromium puts a guest's child with no opener in a guest site instance,
// and from then on a cross-origin isolated page of the profile that starts a
// shared worker fails a check in `browsing_instance.cc`, which exits the main
// process. Read as the HTML standard reads a boolean feature.
function asksForNoOpener({ features }: HandlerDetails): boolean {
  const asks = features.matchAll(
    /(?:^|[\s,])(?:noopener|noreferrer)(?:\s*=\s*([^\s,]*))?(?=[\s,]|$)/gi,
  );
  return [...asks].some(([, value = ""]) => {
    return (
      ["", "true", "yes"].includes(value.toLowerCase()) ||
      (Number.parseInt(value, 10) || 0) !== 0
    );
  });
}

// Whether an open refused as a popup can only be followed in a tab of its own,
// an agent's too: a popup that asks for no opener, which leaves its page where
// it is, and a file the page made (a `blob:` address), which goes with the
// page that made it.
export function needsOwnTab(details: HandlerDetails): boolean {
  return (
    isBlobUrl(details.url) ||
    (details.disposition === "new-window" && asksForNoOpener(details))
  );
}

// A file a page made itself, such as an invoice it wrote as a PDF. A link to
// one opens by address, since it keeps no opener and a popup with none is what
// `asksForNoOpener` refuses.
function isBlobUrl(value: string): boolean {
  return value.startsWith("blob:");
}

// Whether a page may open an address in a tab or window of its own. A web page
// cannot reach a file, so a file address from one is no tab.
function isReachable(url: string, fromUrl: string | undefined): boolean {
  return (
    isHttpUrl(url) ||
    url === "about:blank" ||
    isBlobUrl(url) ||
    (isFileUrl(url) && fromUrl !== undefined && isFileUrl(fromUrl))
  );
}

// Where a tab-open should open in a tab of the window's own, for a window
// that has tabs: a `target=_blank` link (`foreground-tab`), a middle- or
// Cmd-click (`background-tab`), or a popup that can only be a tab
// (`needsOwnTab`), to the web, to a file the page made or, from a page on the
// computer, to another file on it. Null for every other open.
export function newTabOpenOf(
  details: HandlerDetails,
  fromUrl: string | undefined,
): null | { background: boolean; url: string } {
  const opensATab =
    details.disposition === "foreground-tab" ||
    details.disposition === "background-tab" ||
    (needsOwnTab(details) && !isWindowAsk(details));
  if (!opensATab || !isReachable(details.url, fromUrl)) {
    return null;
  }
  return {
    background: details.disposition === "background-tab",
    url: details.url,
  };
}

// A Shift-click on a link, which a browser built on Chromium opens in a window
// of its own. Chromium reports it as `new-window`, as it does a popup, but a
// page's popup always names features (a size, `popup`), and `window.open` with
// none is a tab, so `new-window` with no features and no name is only ever
// the person's Shift-click.
function isWindowAsk(details: HandlerDetails) {
  return (
    details.disposition === "new-window" &&
    details.features.trim() === "" &&
    details.frameName === ""
  );
}

// Where a Shift-click should open in a window of the app's own, to the
// addresses a tab-open reaches. Null for every other open.
export function newWindowOpenOf(
  details: HandlerDetails,
  fromUrl: string | undefined,
): null | { url: string } {
  return isWindowAsk(details) && isReachable(details.url, fromUrl)
    ? { url: details.url }
    : null;
}

// Where a denied open should navigate the guest that asked for it, or null to
// let the denial stand. A denied tab-open is otherwise invisible: the handler
// runs before Chromium mints a WebContents, so nothing opens, the current page
// does not move, and the user gets no signal at all -- on a site that uses
// _blank for its primary links (Amazon's cart titles, say) the browser reads as
// broken. A guest holds one page, so the honest reading of "open this somewhere
// else" is "open it here". Both tab dispositions: `foreground-tab` is a
// target=_blank link, `background-tab` is cmd- or middle-click, and until a
// guest can hold more than one page the only alternative to landing them here
// is dropping them.
export function sameTabNavigationUrl(details: HandlerDetails): null | string {
  const opensATab =
    details.disposition === "foreground-tab" ||
    details.disposition === "background-tab";
  if (!opensATab || !isHttpUrl(details.url)) {
    return null;
  }
  return details.url;
}

/** Addresses the browser itself answers or refuses, whatever app is registered for one. */
const BROWSER_SCHEME =
  /^(?:about|blob|chrome[a-z-]*|data|devtools|file|filesystem|https?|javascript|view-source|wss?):/i;

/**
 * Whether a refused open is of a link only another app opens (`slack://`,
 * `mailto:`), by the app the system names for it, empty where there is none.
 * Its page follows it in place, as it does one with no `target=_blank`, which
 * puts it to the session's permission handler and leaves the page as it is.
 */
export function isForAnotherApp(
  url: string,
  appNameFor: (url: string) => string,
): boolean {
  return (
    URL.canParse(url) && !BROWSER_SCHEME.test(url) && appNameFor(url) !== ""
  );
}

function clampPopupDimension(value: null | string, fallback: number): number {
  const parsed = value == null ? Number.NaN : Number.parseInt(value, 10);
  if (Number.isNaN(parsed)) {
    return fallback;
  }
  return Math.min(Math.max(parsed, 240), 1600);
}

// Size the sign-in popup from the window.open features (clamped), falling back
// to a typical OAuth popup size, and hide the menu bar so it reads as a
// chromeless auth window.
function popupWindowOptions(features: string): BrowserWindowConstructorOptions {
  const parsed = new URLSearchParams(features.replaceAll(",", "&"));
  return {
    autoHideMenuBar: true,
    height: clampPopupDimension(parsed.get("height"), 720),
    width: clampPopupDimension(parsed.get("width"), 520),
  };
}
