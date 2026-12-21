import { windowsBuild } from "@instrument-org/shared/windows-version";
import {
  app,
  type OnBeforeSendHeadersListenerDetails,
  type Session,
  type WebContents,
} from "electron";

// Present the identity of an ordinary Chromium-derived desktop browser for a
// session's outbound requests. Electron's own User-Agent departs from what any
// shipping browser sends in two ways, and some third-party services respond
// differently to it -- rate-limiting avatar/asset loads, or handling sign-in
// inconsistently. Two steps per session:
//
//   1. session.setUserAgent(ua): drop the `Electron/<ver>` token, which names
//      the framework rather than the browser, and reduce the Chrome version to
//      the `<major>.0.0.0` form Chromium has sent since the Chrome 110 UA
//      reduction. This updates both the outbound User-Agent header and the
//      in-page navigator.userAgent.
//   2. onBeforeSendHeaders: give the sec-ch-ua* client hints the session's
//      values, on the requests Chromium would attach them to. Electron returns
//      a null ClientHintsControllerDelegate, so a navigation carries none of
//      its own (Blink adds them to a page's subresource requests) -- a
//      Chrome-shaped UA whose page loads send no client hints is the anomaly
//      this step removes. Electron sends the headers in the order this step
//      returns them, so each keeps the place Chromium gave it.
//
// The UA is derived by editing the real one rather than hand-writing it, so the
// AppleWebKit/Chrome/Safari tokens and the real Chromium major stay accurate and
// feature detection keeps working.
//
// The in-app browser's pages get one of two identities (`BrowserIdentity`).
// `chrome` is the default: the UA stock Chrome sends for this engine, with no
// product token, and the engine's own `Chromium` brands, so it names no brand
// the browser is not. `product-branded` keeps the app's product token in the UA
// and names the app beside Chromium in the brands; only the origins in
// `identity-exceptions.ts` get it. Header and page carry the same identity: the
// headers are written here per request, the page's through applyPageIdentity.
// Neither path writes to the page.
//
// The app's own session keeps the product token with the engine's brands: no
// debugger is attached there, so its page's brands cannot move, and a header
// naming a brand the page denies is the contradiction this module exists to
// prevent.
//
// Workers (service, shared and dedicated) take neither the session's UA nor a
// page's override: their navigator.userAgent is the app-wide
// app.userAgentFallback. So configuring the in-app browser's session also sets
// that fallback to the `chrome` identity, or a site's workers would still see
// the Electron token (Notion's service worker refuses to install on a UA naming
// Electron, taking it for Notion's own desktop app).

const CHROME_VERSION = /\b(?:Chrome|Chromium)\/(\d+)\./;

// The app's own product token, which Electron places immediately before
// `Chrome/`: `<AppName>/<ver>`. Read back out of the UA rather than from
// app.getName()/getVersion() so the brand list and the UA cannot drift, and so
// a dev build's suffixed name ("Instrument(Dev)") carries through unchanged.
const PRODUCT_TOKEN = / (\S[^\s/]*)\/(\S+)(?= Chrome\/)/;

// Chromium derives its brand list from the major version alone: the real brand
// entries plus a GREASE entry whose punctuation, version, and position in the
// list all cycle with that major, so the list stays stable per release while
// staying unparsable as a vendor name.
const GREASE_CHARS = [" ", "(", ":", "-", ".", "/", ")", ";", "=", "?", "_"];
const GREASE_VERSIONS = ["8", "99", "24"];

// Chromium builds the list in a fixed order and then scatters it by
// `shuffled[order[i]] = list[i]`, picking the permutation with `major % count`.
// Reproduced rather than approximated because the permutation is what decides
// list order, and an order that disagrees with the page is the contradiction
// this whole module exists to avoid. Verified against a real Chrome: major 152
// takes `{1, 0, 2}` here and reports Chromium, GREASE, Google Chrome.
const BRAND_ORDERS: Record<number, number[][]> = {
  2: [
    [0, 1],
    [1, 0],
  ],
  3: [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ],
};

// Loopback hosts, which are potentially trustworthy whatever their scheme.
// Chromium counts the whole 127.0.0.0/8 range and every `.localhost` name.
const LOOPBACK_HOST = /^(?:\[::1\]|127(?:\.\d{1,3}){3}|localhost)$/;

/**
 * What a page in the in-app browser says it is. `chrome` is the default for
 * every page; `product-branded` is for the origins `identity-exceptions.ts`
 * lists.
 */
export type BrowserIdentity = "chrome" | "product-branded";

let electronDefault: null | string = null;

/**
 * Electron's own User-Agent, product token and all, as it was before
 * applyStandardUserAgent replaced the app-wide fallback. Read on first use,
 * which comes after the app has its name.
 */
export function electronDefaultUserAgent(): string {
  electronDefault ??= app.userAgentFallback;
  return electronDefault;
}

// Give a guest's page the identity its headers carry: navigator.userAgent and
// navigator.userAgentData, which only CDP can set without writing to the page.
// Requires an attached debugger, so this is the half of the pair the app's own
// session cannot have. It reaches the document a pending navigation commits, so
// it is sent as a navigation starts or redirects; it reloads and cancels
// nothing, unlike webContents.setUserAgent.
//
// `acceptLanguage` rides along because it is the only thing that moves
// navigator.languages: session.setUserAgent's own accept-language argument
// reaches the header and stops there, so setting one without the other leaves
// the page listing languages its requests do not ask for. `platform` is left off
// so Blink keeps its own navigator.platform, which is already right.
//
// The override lives on the page target for as long as the debugger stays
// attached, across navigations, until the next call replaces it. It does not
// reach out-of-process subframes, which report the session's UA and the
// engine's own brands: the `chrome` identity.
export function applyPageIdentity(
  wc: WebContents,
  identity: BrowserIdentity,
): void {
  const userAgent = identityUserAgent(electronDefaultUserAgent(), identity);
  const metadata = userAgentMetadata({
    arch: process.arch,
    chromeVersion: process.versions.chrome,
    platform: process.platform,
    systemVersion: process.getSystemVersion(),
    userAgent,
  });
  if (metadata == null) {
    return;
  }
  wc.debugger
    .sendCommand("Emulation.setUserAgentOverride", {
      acceptLanguage: preferredEmulatedLanguages(),
      userAgent,
      userAgentMetadata: metadata,
    })
    .catch(() => {
      // A guest torn down mid-attach is the ordinary case here, and a guest
      // that keeps the engine's brands is a worse identity, not a broken one.
    });
}

// Apply the normalized User-Agent to a session: clean the UA (both the outbound
// header and in-page navigator.userAgent via setUserAgent) and add matching
// client hints. Re-callable: setUserAgent and the single onBeforeSendHeaders
// listener are both overwriting, so re-invoking on a session just re-applies
// the same values.
//
// `identityOf` belongs to the in-app browser's session, whose pages also get
// their identity through applyPageIdentity: it names each request's identity,
// and the session's own UA becomes the `chrome` one, which is what a frame or
// worker no override reaches reports. Without it (the app's own session) the UA
// keeps the product token and the brands stay the engine's.
//
// `originOf` names an `Origin` a request sends in place of the network
// stack's, for a load main starts on a page's behalf.
export function applyStandardUserAgent(
  ses: Session,
  {
    identityOf,
    originOf,
    otherRequestHeaders = (_details, headers) => headers,
  }: {
    identityOf?: (details: {
      resourceType: string;
      url: string;
      webContentsId?: number;
    }) => BrowserIdentity;
    originOf?: (details: {
      method: string;
      resourceType: string;
      url: string;
      webContentsId?: number;
    }) => string | undefined;
    /**
     * What else the session's one `onBeforeSendHeaders` listener does to a
     * request's headers, after the identity's: Electron keeps one listener
     * per event, so they share it.
     */
    otherRequestHeaders?: (
      details: OnBeforeSendHeadersListenerDetails,
      headers: Record<string, string>,
    ) => Record<string, string>;
  } = {},
): void {
  const engineUserAgent = electronDefaultUserAgent();
  ses.setUserAgent(
    identityOf == null
      ? normalizeUserAgent(engineUserAgent)
      : identityUserAgent(engineUserAgent, "chrome"),
    preferredAcceptLanguage(),
  );
  if (identityOf != null) {
    app.userAgentFallback = identityUserAgent(engineUserAgent, "chrome");
  }
  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const identity = identityOf?.(details);
    const origin = originOf?.(details);
    if (origin) {
      details.requestHeaders.Origin = origin;
    }
    callback({
      requestHeaders: otherRequestHeaders(
        details,
        standardUserAgentHeaders({
          acceptLanguage: preferredAcceptLanguage(),
          platform: process.platform,
          productBranded: identity === "product-branded",
          requestHeaders: details.requestHeaders,
          url: details.url,
          userAgent:
            identity == null
              ? ses.getUserAgent()
              : identityUserAgent(engineUserAgent, identity),
        }),
      ),
    });
  });
}

// The UA an identity sends, from Electron's own. `product-branded` is the
// normalized UA, product token and all; `chrome` drops the token too, leaving
// what stock Chrome sends for this engine and platform.
export function identityUserAgent(
  electronUserAgent: string,
  identity: BrowserIdentity,
): string {
  const normalized = normalizeUserAgent(electronUserAgent);
  return identity === "product-branded"
    ? normalized
    : normalized.replace(PRODUCT_TOKEN, "");
}

// Whether Chromium would attach client hints to a request for this URL. It
// restricts them to potentially trustworthy origins, so hinting a plain http://
// request is a header no real Chrome sends -- the same kind of contradiction as
// naming a brand the page denies, pointed the other way.
export function isPotentiallyTrustworthy(url: string): boolean {
  const parsed = URL.parse(url);
  if (parsed == null) {
    return false;
  }
  return (
    parsed.protocol === "https:" ||
    parsed.protocol === "wss:" ||
    LOOPBACK_HOST.test(parsed.hostname) ||
    parsed.hostname.endsWith(".localhost")
  );
}

// Electron's default User-Agent:
//   ...(KHTML, like Gecko) <AppName>/<ver> Chrome/<full> Electron/<ver> Safari/537.36
// Remove the Electron token, which names the framework and not the browser, and
// reduce `Chrome/<full>` to `<major>.0.0.0` -- the build and patch numbers
// Chromium froze in the Chrome 110 UA reduction, which no shipping Chromium
// browser has sent since. The app-name token stays; identityUserAgent drops it
// for the `chrome` identity.
//
// Idempotent: an already-reduced version re-reduces to itself, and a UA with no
// Electron token no-ops.
export function normalizeUserAgent(userAgent: string): string {
  return userAgent
    .replace(/(\bChrome\/\d+)\.\d+\.\d+\.\d+/, "$1.0.0.0")
    .replace(/ Electron\/\S+/, "");
}

export function platformHint(platform: NodeJS.Platform): string {
  if (platform === "darwin") {
    return '"macOS"';
  }
  if (platform === "win32") {
    return '"Windows"';
  }
  return '"Linux"';
}

// The app's brand entry for the client-hint brand list, read out of the UA's
// product token. Chromium reports a brand's significant version, so the entry
// takes the token's major and keeps the full one for `fullVersionList`.
export function productBrand(
  userAgent: string,
): null | { brand: string; fullVersion: string; version: string } {
  const match = PRODUCT_TOKEN.exec(userAgent);
  const brand = match?.[1];
  const fullVersion = match?.[2];
  if (brand == null || fullVersion == null) {
    return null;
  }
  return {
    brand,
    fullVersion,
    version: fullVersion.split(".")[0] ?? fullVersion,
  };
}

// The brand list Chromium generates for a given major version, in the order it
// generates it. `sec-ch-ua` has to serialize whatever the page reports through
// navigator.userAgentData for the two surfaces to describe the same browser.
//
// `product` adds the app's own brand beside Chromium, which is what the
// `product-branded` identity names. It belongs only to a request whose page also
// gets that identity's metadata (applyPageIdentity); without that second half it
// would name a brand the page denies, which is the mismatch this module exists
// to prevent -- so it travels with the override, never on its own.
export function secChUaBrands(
  major: number,
  { product }: { product: null | { brand: string; version: string } },
): { brand: string; version: string }[] {
  const grease = {
    brand: `Not${cycle(GREASE_CHARS, major)}A${cycle(GREASE_CHARS, major + 1)}Brand`,
    version: cycle(GREASE_VERSIONS, major),
  };
  const generated = [grease, { brand: "Chromium", version: String(major) }];
  if (product != null) {
    generated.push({ brand: product.brand, version: product.version });
  }
  return scatterBrands(generated, major);
}

// Serialize the brand list for the Chrome major version left in the UA. Returns
// null when no Chrome/Chromium version is present to derive from.
export function secChUaHeader(
  userAgent: string,
  options: { product: null | { brand: string; version: string } },
): null | string {
  const major = CHROME_VERSION.exec(userAgent)?.[1];
  return major == null
    ? null
    : secChUaBrands(Number(major), options)
        .map(({ brand, version }) => `"${brand}";v="${version}"`)
        .join(", ");
}

// Pure core: given the request's headers and the inputs, return a new header map
// with the normalized UA and consistent client hints. Exported for unit testing
// without touching Electron.
export function standardUserAgentHeaders({
  acceptLanguage,
  platform,
  productBranded = false,
  requestHeaders,
  url,
  userAgent,
}: {
  acceptLanguage: string;
  platform: NodeJS.Platform;
  productBranded?: boolean;
  requestHeaders: Record<string, string>;
  url: string;
  userAgent: string;
}): Record<string, string> {
  const cleanUserAgent = normalizeUserAgent(userAgent);
  const hinted = isPotentiallyTrustworthy(url);
  const secChUa = secChUaHeader(cleanUserAgent, {
    product: productBranded ? productBrand(cleanUserAgent) : null,
  });

  // The value each header this sets takes, by canonical name, in the order
  // Chrome sends the hints ahead of a navigation. Undefined drops the header.
  const hints: Record<string, string | undefined> = {
    "sec-ch-ua": hinted ? (secChUa ?? undefined) : undefined,
    "sec-ch-ua-mobile": hinted ? "?0" : undefined,
    "sec-ch-ua-platform": hinted ? platformHint(platform) : undefined,
  };
  const set: Record<string, string | undefined> = {
    ...hints,
    "User-Agent": cleanUserAgent,
    "Accept-Language": acceptLanguage,
  };
  const canonical = new Map(
    Object.keys(set).map((name) => [name.toLowerCase(), name]),
  );
  const present = new Set(
    Object.keys(requestHeaders).map((key) => key.toLowerCase()),
  );

  // A header Chromium already wrote keeps its place with the value set here,
  // once whatever its case. Hints it did not write go first, where Chrome
  // puts them on a navigation; anything else missing goes last.
  // Accept-Language always goes last, where Chrome's network stack adds it:
  // the session's own (from setUserAgent) arrives right after User-Agent.
  const headers: Record<string, string> = {};
  const write = (name: string) => {
    const value = set[name];
    if (value != null && !(name in headers)) {
      headers[name] = value;
    }
  };
  for (const name of Object.keys(hints)) {
    if (!present.has(name)) {
      write(name);
    }
  }
  for (const [key, value] of Object.entries(requestHeaders)) {
    const name = canonical.get(key.toLowerCase());
    if (name == null) {
      headers[key] = value;
    } else if (name !== "Accept-Language") {
      write(name);
    }
  }
  for (const name of Object.keys(set)) {
    write(name);
  }
  return headers;
}

// The UniversalApiContract each Windows build brought, newest first. Server 2022
// (20348) has one of its own.
const WINDOWS_API_CONTRACTS: readonly [build: number, contract: number][] = [
  [26_100, 19],
  [22_621, 15],
  [22_000, 14],
  [20_348, 12],
  [19_041, 10],
  [18_362, 8],
  [17_763, 7],
  [17_134, 6],
  [16_299, 5],
  [15_063, 4],
  [14_393, 3],
  [10_586, 2],
  [10_240, 1],
];

// The platformVersion Blink reports (`GetPlatformVersion` in Chromium's
// user_agent_utils.cc). On Windows that is not the system version, which reads
// 10.0 on 10 and 11 alike, but the UniversalApiContract's, which sites read
// Windows 11 from (13 and up). Chromium reads it from the registry; it goes with
// the build, and a build newer than the table gets its newest, as Chromium falls
// back to the newest it knows. On Linux it is empty.
function platformVersionHint(
  platform: NodeJS.Platform,
  systemVersion: string,
): string {
  if (platform === "linux") {
    return "";
  }
  if (platform !== "win32") {
    return systemVersion;
  }
  const build = windowsBuild(systemVersion) ?? 0;
  const contract = WINDOWS_API_CONTRACTS.find(([from]) => build >= from)?.[1];
  return `${contract ?? 0}.0.0`;
}

// The `userAgentMetadata` for CDP's Emulation.setUserAgentOverride, which is how
// navigator.userAgentData gets a value without writing to the page. Blink serves
// the API from this, so the properties stay native and no descriptor or function
// source is disturbed -- the reason this is a correction rather than a disguise.
//
// Every field Blink derives itself is reproduced here rather than dropped,
// because an omitted field comes back empty rather than falling back, and a
// getHighEntropyValues() call that returns nothing is its own inconsistency.
// The platform values are Node-derivable: `platformVersionHint` gives the
// platformVersion Blink reports, and process.arch gives the rest.
//
// `chromeVersion` is process.versions.chrome, not the UA's version, because the
// UA carries the reduced `<major>.0.0.0` while the high-entropy hints report the
// real build -- which is the same split a real Chrome makes.
export function userAgentMetadata({
  arch,
  chromeVersion,
  platform,
  systemVersion,
  userAgent,
}: {
  arch: string;
  chromeVersion: string;
  platform: NodeJS.Platform;
  systemVersion: string;
  userAgent: string;
}): null | Record<string, unknown> {
  const major = CHROME_VERSION.exec(userAgent)?.[1];
  if (major == null) {
    return null;
  }
  const product = productBrand(userAgent);
  const brands = secChUaBrands(Number(major), { product });
  return {
    architecture: arch === "arm64" || arch === "arm" ? "arm" : "x86",
    bitness: arch.includes("32") ? "32" : "64",
    brands,
    fullVersion: chromeVersion,
    // Each brand reports its own full version: the app's from its product token,
    // the GREASE entry's padded out of its own rather than borrowed from the
    // engine, and Chromium's the real build. This is what Blink reports.
    fullVersionList: brands.map(({ brand, version }) => {
      if (brand === product?.brand) {
        return { brand, version: product.fullVersion };
      }
      return {
        brand,
        version: brand.startsWith("Not") ? `${version}.0.0.0` : chromeVersion,
      };
    }),
    mobile: false,
    model: "",
    platform: platformHint(platform).replaceAll('"', ""),
    platformVersion: platformVersionHint(platform, systemVersion),
    wow64: false,
  };
}

// Build a quality-weighted `Accept-Language` from an ordered preference list:
// the first language keeps q=1, each subsequent one drops 0.1 (floored at 0.1).
export function weightedAcceptLanguage(languages: string[]): string {
  return withBaseLanguages(languages)
    .map((language, index) =>
      index === 0
        ? language
        : `${language};q=${Math.max(1 - index * 0.1, 0.1).toFixed(1)}`,
    )
    .join(",");
}

// Follow each region-qualified tag with its bare base, which is what Chrome
// sends and, because Blink derives navigator.languages from this same string,
// what the page then reports. A system set to en-US gives `en-US,en;q=0.9` and
// `["en-US", "en"]`; sending the region alone leaves a one-entry languages list
// no ordinary install produces. Order is preserved and repeats are dropped, so a
// list already naming a base keeps its own position for it.
export function withBaseLanguages(languages: string[]): string[] {
  const expanded: string[] = [];
  for (const language of languages) {
    const base = language.split("-")[0];
    for (const tag of base == null || base === language
      ? [language]
      : [language, base]) {
      if (!expanded.includes(tag)) {
        expanded.push(tag);
      }
    }
  }
  return expanded;
}

function cycle(pool: string[], index: number): string {
  return pool[index % pool.length] ?? "";
}

function preferredAcceptLanguage(): string {
  return weightedAcceptLanguage(preferredLanguages());
}

// The same list the header carries, without quality weights. CDP splits this
// string on commas and hands the pieces to navigator.languages verbatim, so a
// weighted one puts the literal tag "en;q=0.9" in the page -- not a language any
// browser reports. Chrome makes the same distinction: weights on the header,
// bare tags in the page.
function preferredEmulatedLanguages(): string {
  return withBaseLanguages(preferredLanguages()).join(",");
}

function preferredLanguages(): string[] {
  const languages = app.getPreferredSystemLanguages();
  return languages.length > 0 ? languages : [app.getLocale()];
}

// Chromium's own shuffle: a scatter, so entry i lands at order[i] rather than
// being read from it. Reading it as a gather flips the three-brand orders that
// are not their own inverse.
function scatterBrands<T>(generated: T[], major: number): T[] {
  const orders = BRAND_ORDERS[generated.length];
  if (orders == null) {
    return generated;
  }
  const order = orders[major % orders.length] ?? [];
  const shuffled = [...generated];
  for (const [index, entry] of generated.entries()) {
    const target = order[index];
    if (target != null) {
      shuffled[target] = entry;
    }
  }
  return shuffled;
}
