import { logger } from "@/electron-main/lib/electron-logger";
import { publisher } from "@/electron-main/rpc/publisher";
import { getWorkspacePreferences } from "@/electron-main/stores/workspace/preferences";
import type * as Adblocker from "@ghostery/adblocker";
import type { IBackgroundCallback } from "@ghostery/adblocker-electron-preload";
import {
  app,
  type CallbackResponse,
  type HeadersReceivedResponse,
  ipcMain,
  type IpcMainInvokeEvent,
  net,
  type OnBeforeRequestListenerDetails,
  type OnHeadersReceivedListenerDetails,
  type Session,
  type WebContents,
} from "electron";
import { createRequire } from "node:module";
import fs from "node:fs/promises";
import path from "node:path";
import { noop } from "radashi";
import { parse } from "tldts";
import { withoutWww } from "@instrument-org/shared";

import { buildEngine, textOf } from "./content-blocking-build";
import createEngineWorker from "./content-blocking-worker?nodeWorker";

/**
 * Ad and tracker blocking for the in-app browser, the way Brave does it out of
 * the box: EasyList, EasyPrivacy, and uBlock Origin's lists, through
 * Ghostery's engine.
 *
 * The engine's own Electron wrapper is not used, because it takes the session's
 * `onBeforeRequest` and `onHeadersReceived` for itself and Electron keeps one
 * listener per event, so enabling it would silently drop the local-file policy
 * (`local-file-policy.ts`). Instead the guest session's one listener asks
 * `blockedRequestResponse` about every request that is not a file, and this
 * module owns the rest: the CSP filters, and the preload that hides ad
 * elements a request block cannot reach (the search engine's own ads among
 * them, which are served from its own origin).
 *
 * A document is never blocked, only what it loads, so a navigation the person
 * or the agent makes always lands. Turned off for the workspace, or for one
 * site, from the shield in the browser's row and the Extensions page; the
 * change applies from the next load.
 */

/** How long a built engine serves before the lists are fetched again. */
const REFRESH_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The built engine under userData. The number goes up when the way the lists
 * are read changes or `SCRIPTS` does, so an engine built the old way is not
 * served for the rest of its week.
 */
const ENGINE_FILE = "content-blocking-engine-3.bin";
/**
 * Engines earlier builds wrote: up to 3.1.13, some with rules in them that
 * blocked most sites' scripts (`MISREAD_RULE` in the worker), then with
 * whatever scripts Ghostery's repository had that week.
 */
const OLD_ENGINE_FILES = [
  "content-blocking-engine.bin",
  "content-blocking-engine-2.bin",
];

const UBLOCK_ORIGIN =
  "https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/";

/**
 * With `UBLOCK_LISTS`, Ghostery's ads-and-tracking set, fetched from where
 * each list is published rather than from the engine's mirror of them, which
 * updates only when that repository's bot lands a commit and drops uBlock
 * Origin's newer yearly lists.
 */
const FILTER_LISTS = [
  "https://easylist.to/easylist/easylist.txt",
  "https://easylist.to/easylist/easyprivacy.txt",
  "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=0&mimetype=plaintext",
];

/**
 * uBlock Origin's lists, the only ones whose rules may run its trusted
 * scripts. The main one pulls in the yearly ones with `!#include`, which
 * `fetchList` follows.
 */
const UBLOCK_LISTS = [
  "filters.txt",
  "badware.txt",
  "privacy.txt",
  "quick-fixes.txt",
  "unbreak.txt",
].map((name) => `${UBLOCK_ORIGIN}${name}`);

/**
 * uBlock Origin's scripts, which a list's rules run in a page by name, and its
 * stand-ins for files a rule blocks, as Ghostery builds them into one file.
 * The lists are text the engine reads, but this is code that runs as the site
 * a person is signed in to, so it comes from one commit and is used only while
 * its bytes are the ones that were read before it was chosen. A rule naming a
 * script it does not have does nothing. Move the commit and the hash together,
 * and `ENGINE_FILE` with them, when `@ghostery/adblocker` is updated.
 */
const SCRIPTS = {
  sha256: "5ce0ce483f0e5514308ccb0240960a9dd7bfeab417debeef96960dce2c95f690",
  url: "https://raw.githubusercontent.com/ghostery/adblocker/7f5784d0a1dc177171ee3d6d39a7e4ac7a7eecec/packages/adblocker/assets/ublock-origin/resources.json",
};

const INJECT_CHANNEL = "@ghostery/adblocker/inject-cosmetic-filters";
const MUTATION_OBSERVER_CHANNEL =
  "@ghostery/adblocker/is-mutation-observer-enabled";

const log = logger.scope("content-blocking");

let engine: Adblocker.FiltersEngine | null = null;
/**
 * The blocking library, loaded with the engine rather than with the app, so
 * it is set whenever `engine` is.
 */
let adblocker: typeof Adblocker | null = null;
let loading: Promise<void> | null = null;
let blockAds: boolean | null = null;
let offSites: ReadonlySet<string> | null = null;
/** When the lists the engine was built from were fetched, once it has loaded. */
let listsUpdatedAt: null | number = null;
/**
 * Each page's site and the hosts refused it since it began, by its web
 * contents id: what the shield says about a tab, and which site's choice
 * applies to everything the page loads.
 */
const pages = new Map<number, { blocked: Set<string>; site: string }>();
let changeTimer: NodeJS.Timeout | null = null;
let isExempt: (webContentsId: number) => boolean = () => false;
/** The guest session, whose pages alone ask the engine for anything. */
let blockingSession: null | Session = null;

/**
 * Block in `guestSession` from now on, except in the pages `exempt` names by
 * their web contents id. Called once, by the session's setup: the preload is
 * registered on the session and the IPC handlers in the process.
 */
export function enableContentBlocking(
  guestSession: Session,
  exempt: (webContentsId: number) => boolean,
) {
  isExempt = exempt;
  blockingSession = guestSession;
  app.on("web-contents-created", (_event, contents) => {
    if (contents.session === guestSession) {
      followPages(contents);
    }
  });
  loading ??= loadEngine();
  ipcMain.handle(INJECT_CHANNEL, injectCosmeticFilters);
  ipcMain.handle(
    MUTATION_OBSERVER_CHANNEL,
    (event) =>
      event.sender.session === blockingSession &&
      isBlockingIn(event.sender.id) &&
      engine?.config.enableMutationObserver === true,
  );
  guestSession.registerPreloadScript({
    filePath: createRequire(import.meta.url).resolve(
      "@ghostery/adblocker-electron-preload",
    ),
    type: "frame",
  });
}

/** What the guest session's request listener answers for a non-file request. */
export function blockedRequestResponse(
  details: OnBeforeRequestListenerDetails,
): CallbackResponse {
  const id = details.webContentsId;
  if (
    !engine ||
    !adblocker ||
    !isBlockingIn(
      id,
      id === undefined ? workerSiteOf(details.referrer) : undefined,
    )
  ) {
    return {};
  }
  const request = requestFrom(adblocker, details);
  if (request.isMainFrame()) {
    return {};
  }
  const { match, redirect } = engine.match(request);
  if ((match || redirect) && id !== undefined) {
    noteBlocked(id, request.hostname);
  }
  if (redirect) {
    return { redirectURL: redirect.dataUrl };
  }
  return match ? { cancel: true } : {};
}

/** What the guest session's headers listener answers first: the blocking engine's CSP filters for a page or a frame. */
export function cspResponse(
  details: OnHeadersReceivedListenerDetails,
): HeadersReceivedResponse {
  // A page's own document is judged by its own site, since the tab is still
  // on the page it is leaving.
  if (
    !engine ||
    !adblocker ||
    !isBlockingIn(
      details.webContentsId,
      details.resourceType === "mainFrame"
        ? adBlockingSiteOf(details.url)
        : undefined,
    ) ||
    (details.resourceType !== "mainFrame" &&
      details.resourceType !== "subFrame")
  ) {
    return {};
  }
  const directives = engine.getCSPDirectives(requestFrom(adblocker, details));
  if (directives === undefined) {
    return {};
  }
  const policies = directives.split(";").map((policy) => policy.trim());
  const responseHeaders = { ...details.responseHeaders };
  for (const [name, values] of Object.entries(responseHeaders)) {
    if (name.toLowerCase() === "content-security-policy") {
      policies.push(...values);
      delete responseHeaders[name];
    }
  }
  responseHeaders["content-security-policy"] = [policies.join(";")];
  return { responseHeaders };
}

function requestFrom(
  { Request }: typeof Adblocker,
  details: OnBeforeRequestListenerDetails | OnHeadersReceivedListenerDetails,
) {
  return Request.fromRawDetails({
    requestId: `${details.id}`,
    sourceUrl: sourceUrlOf(details),
    tabId: details.webContentsId,
    type: details.resourceType,
    url: details.url,
  });
}

/**
 * The page a request was made from, which decides whether it is third-party
 * and which site's exceptions apply. For what a document loads, that is the
 * document's own address: the referrer is often only its origin, or empty
 * under a `no-referrer` policy, and an empty one reads as first-party. A
 * document itself is a navigation of its frame, whose address is still the
 * page it is leaving, so it keeps the referrer.
 */
function sourceUrlOf(
  details: OnBeforeRequestListenerDetails | OnHeadersReceivedListenerDetails,
) {
  if (
    details.resourceType === "mainFrame" ||
    details.resourceType === "subFrame"
  ) {
    return details.referrer;
  }
  try {
    // A frame at about:blank or srcdoc has no site of its own to go by.
    const url = details.frame?.url;
    return url?.startsWith("http") ? url : details.referrer;
  } catch {
    // The frame went with its page while the request was on its way.
    return details.referrer;
  }
}

/**
 * The preload's ask, once at load with the address and again as classes and
 * ids appear: the styles that hide what the lists name, and the scriptlets
 * they run, applied to the frame that asked.
 */
function injectCosmeticFilters(
  event: IpcMainInvokeEvent,
  url: unknown,
  msg?: IBackgroundCallback,
) {
  if (
    !engine ||
    typeof url !== "string" ||
    event.sender.session !== blockingSession ||
    !isBlockingIn(event.sender.id)
  ) {
    return;
  }
  const isFirstRun = msg === undefined;
  const { domain, hostname } = parse(url);
  if (!hostname) {
    return;
  }
  const { active, scripts, styles } = engine.getCosmeticsFilters({
    callerContext: {
      frameId: event.frameId,
      lifecycle: msg?.lifecycle,
      processId: event.processId,
    },
    classes: msg?.classes,
    domain: domain ?? "",
    getBaseRules: isFirstRun,
    getExtendedRules: false,
    getInjectionRules: isFirstRun,
    getRulesFromDOM: !isFirstRun,
    getRulesFromHostname: isFirstRun,
    hostname,
    hrefs: msg?.hrefs,
    ids: msg?.ids,
    url,
  });
  if (!active) {
    return;
  }
  if (styles.length > 0) {
    // Rejects when the page goes away first, which needs no styles.
    event.sender.insertCSS(styles, { cssOrigin: "user" }).catch(noop);
  }
  if (scripts.length === 0) {
    return;
  }
  // One script per frame, the way uBlock Origin injects them: each scriptlet
  // carries its own copy of the helpers it shares with the others, and run
  // apart, the copies wrap `Function.prototype.toString` around one another
  // until every call of it overflows the stack, which a site that fingerprints
  // its own functions (x.com's sign-in) reads as a bot. Into the frame that
  // asked, and at once: the web contents' own `executeJavaScript` waits for
  // the whole page to finish loading.
  event.senderFrame
    ?.executeJavaScript(`(() => {\n${scripts.join("\n;\n")}\n})();`, true)
    .catch((error: unknown) => {
      log.warn("scriptlets failed", error);
    });
}

/** Whether the person has blocking on for this workspace. */
export function isBlocking() {
  if (blockAds === null) {
    const preferences = getWorkspacePreferences();
    blockAds = preferences.get("blockAds");
    preferences.onDidChange("blockAds", (value) => {
      blockAds = value ?? true;
    });
  }
  return blockAds;
}

/**
 * Whether what the page in `webContentsId` loads is blocked: blocking is on
 * for the workspace, no agent turned it off in the page's tab, and the person
 * did not turn it off on the page's site, or on `pageSite` when given.
 */
function isBlockingIn(webContentsId: number | undefined, pageSite?: string) {
  if (!isBlocking()) {
    return false;
  }
  if (webContentsId === undefined) {
    return pageSite === undefined || !sitesOff().has(pageSite);
  }
  const site = pageSite ?? pages.get(webContentsId)?.site;
  return (
    !isExempt(webContentsId) && (site === undefined || !sitesOff().has(site))
  );
}

/** The sites the person turned blocking off on, kept current with the preference. */
function sitesOff(): ReadonlySet<string> {
  if (offSites === null) {
    const preferences = getWorkspacePreferences();
    offSites = new Set(preferences.get("adBlockOffSites"));
    preferences.onDidChange("adBlockOffSites", (value) => {
      offSites = new Set(value);
    });
  }
  return offSites;
}

/**
 * The site an address is on, which blocking is turned off for: its
 * registrable domain, so `www.` and a site's other hosts go together, or the
 * host itself where it has none (an IP address, `localhost`).
 */
function adBlockingSiteOf(url: string): string {
  const { domain, hostname } = parse(url);
  return domain ?? hostname ?? "";
}

/**
 * The site a request no page made was made for. Electron gives a service or
 * shared worker's requests no web contents id, but their referrer is the
 * worker's own address, or its origin for another site's, so blocking turned
 * off for a site covers its workers too. A request sent with no referrer names
 * no site and is blocked as usual.
 */
function workerSiteOf(referrer: string): string | undefined {
  return referrer.startsWith("http") ? adBlockingSiteOf(referrer) : undefined;
}

/**
 * Keeps `pages` current for one of the session's contents: what was blocked
 * starts over when a new document starts loading in its main frame, and the
 * site is the one that document commits on, after any redirects. Read from
 * the contents rather than its requests, since Electron gives a document's
 * own request no web contents id.
 */
function followPages(contents: WebContents) {
  const id = contents.id;
  contents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
    const page = pages.get(id);
    if (isMainFrame && !isSameDocument && page && page.blocked.size > 0) {
      page.blocked = new Set();
      changed();
    }
  });
  contents.on("did-navigate", (_event, url) => {
    pages.set(id, {
      blocked: pages.get(id)?.blocked ?? new Set(),
      site: adBlockingSiteOf(url),
    });
    changed();
  });
  contents.once("destroyed", () => {
    pages.delete(id);
    changed();
  });
}

function noteBlocked(webContentsId: number, hostname: string) {
  const page = pages.get(webContentsId);
  const host = withoutWww(hostname);
  if (page && host && !page.blocked.has(host)) {
    page.blocked.add(host);
    changed();
  }
}

/**
 * Says that what the shield shows changed, at most every quarter second: a
 * page loading refuses many hosts in a burst.
 */
export function adBlockingChanged() {
  changeTimer ??= setTimeout(() => {
    changeTimer = null;
    publisher.publish("browser.ad-blocking-changed", null);
  }, 250);
}
const changed = adBlockingChanged;

/**
 * What blocking did on each page, by its web contents id, and when its lists
 * were fetched.
 */
export function adBlockingReport(): {
  listsUpdatedAt: null | number;
  pages: { blocked: string[]; site: string; webContentsId: number }[];
} {
  return {
    listsUpdatedAt,
    pages: [...pages].map(([webContentsId, page]) => ({
      blocked: [...page.blocked],
      site: page.site,
      webContentsId,
    })),
  };
}

/**
 * The engine last built, from disk, then rebuilt from the published lists when
 * there is none or it is a week old. A failed fetch keeps whatever loaded; with
 * nothing on disk either, pages load unblocked until the next launch.
 */
async function loadEngine() {
  const userData = app.getPath("userData");
  const cachePath = path.join(userData, ENGINE_FILE);
  for (const old of OLD_ENGINE_FILES) {
    void fs.rm(path.join(userData, old), { force: true }).catch(noop);
  }
  // The library and the engine on disk are read at once.
  const [library, cached] = await Promise.all([
    import("@ghostery/adblocker").catch((error: unknown) => {
      log.warn("could not load the blocking library", error);
      return null;
    }),
    Promise.all([fs.readFile(cachePath), fs.stat(cachePath)]).catch(() => null),
  ]);
  if (!library) {
    return;
  }
  adblocker = library;
  const { FiltersEngine } = library;
  let age = Number.POSITIVE_INFINITY;
  try {
    if (cached) {
      const [buffer, stat] = cached;
      engine = FiltersEngine.deserialize(buffer);
      age = Date.now() - stat.mtimeMs;
      listsUpdatedAt = stat.mtimeMs;
    }
  } catch {
    // An engine an older version of the engine wrote.
  }
  if (age < REFRESH_AFTER_MS) {
    return;
  }
  try {
    const [lists, trustedLists, resources] = await Promise.all([
      fetchLists(FILTER_LISTS),
      fetchLists(UBLOCK_LISTS),
      fetchScripts(),
    ]);
    // Built in a worker: parsing the lists is seconds of CPU on a slow
    // computer, and on main it holds up the windows loading at launch.
    const bytes = await buildEngine(createEngineWorker, {
      lists,
      resources,
      trustedLists,
    });
    engine = FiltersEngine.deserialize(bytes);
    listsUpdatedAt = Date.now();
    changed();
    await fs.writeFile(cachePath, bytes);
  } catch (error) {
    log.warn("could not refresh the block lists", error);
  }
}

/**
 * The lists come over Electron's network stack rather than Node's `fetch`.
 * easylist.to answers `Connection: close`, and Node's bundled undici throws an
 * uncaught `assert(!this.paused)` from `onHttpSocketEnd` when such a socket
 * ends while backpressure has paused its parser, which a main process busy
 * opening the browser makes likely (nodejs/undici#5360, fixed in undici 8.10
 * by #5474, after the undici this Electron's Node bundles).
 */
function fetchOverChromium(url: string) {
  return net.fetch(url);
}

/** The scripts' file, or an error where it is not the one `SCRIPTS` names. */
async function fetchScripts(): Promise<string> {
  const response = await fetchOverChromium(SCRIPTS.url);
  if (!response.ok) {
    throw new Error(`${response.status} fetching ${SCRIPTS.url}`);
  }
  return textOf(new Uint8Array(await response.arrayBuffer()), SCRIPTS.sha256);
}

async function fetchLists(urls: string[]): Promise<string> {
  const lists = await Promise.all(urls.map((url) => fetchList(url, new Set())));
  return lists.join("\n");
}

/**
 * A list's text with each `!#include` replaced by the list it names, which
 * sits beside it. `seen` keeps a list that includes itself from looping.
 */
async function fetchList(url: string, seen: Set<string>): Promise<string> {
  if (seen.has(url)) {
    return "";
  }
  seen.add(url);
  const response = await fetchOverChromium(url);
  if (!response.ok) {
    throw new Error(`${response.status} fetching ${url}`);
  }
  const lines = (await response.text()).split("\n");
  const expanded = await Promise.all(
    lines.map(async (line) => {
      const included = /^!#include (\S+)/.exec(line)?.[1];
      return included ? fetchList(new URL(included, url).href, seen) : line;
    }),
  );
  return expanded.join("\n");
}
