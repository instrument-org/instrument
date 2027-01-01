import type { BrowserIdentity } from "./user-agent";

/**
 * An origin whose pages get an identity other than the default `chrome` one.
 * The rules an entry is held to are in `docs/architecture/in-app-browser.md`
 * (Browser identity).
 */
type IdentityException = {
  /** What to check before taking the entry out, and what result means it can go. */
  readonly removeWhen: string;
  /** Where the measurement that justifies the entry is described. */
  readonly evidence: string;
  readonly identity: Exclude<BrowserIdentity, "chrome">;
  /**
   * Whether the origin's frames in other sites' pages take the identity too,
   * in their requests. The frame's page still reports `chrome`.
   */
  readonly inFrames?: true;
  /** The narrowest scope that works: one origin, scheme and host. */
  readonly origin: string;
  /** What fails on this origin under the default identity. */
  readonly reason: string;
};

const PLAYBACK_REASON =
  "A video stops about 45 to 60 seconds in unless the browser names itself.";
const PLAYBACK_EVIDENCE =
  "A controlled comparison of identities on Electron 46 (Chromium 160), playing one video past a minute on its own page and embedded in another site. See docs/architecture/in-app-browser.md#browser-identity.";
const PLAYBACK_REMOVE_WHEN =
  "A video over a minute long plays to its end under the default identity on the current engine, on its own page and embedded.";

const FIRST_VISIT = {
  evidence:
    "A controlled comparison of first visits with no cookies on Electron 46 (Chromium 160), with and without client hints on the page load. See docs/architecture/in-app-browser.md#browser-identity.",
  identity: "chrome-unhinted",
  reason:
    "A first visit gets an error page when the page load carries client hints.",
  removeWhen:
    "A first visit with no cookies loads under the default identity on the current engine, several times in a row.",
} as const;

/**
 * Every origin the in-app browser presents another identity to. A page
 * navigated to one of these, top level, takes the entry's identity in its
 * headers and in `navigator`, and a frame on one marked `inFrames` takes it in
 * its headers; everything else is `chrome`.
 */
export const identityExceptions: readonly IdentityException[] = [
  {
    evidence:
      "A controlled comparison of identities on this origin on Electron 45 (Chromium 156), reached directly and through other sites' sign-in redirects and popups. See docs/architecture/in-app-browser.md#browser-identity.",
    identity: "product-branded",
    origin: "https://accounts.google.com",
    reason:
      "Sign-in for this service accepts only a browser that names itself.",
    removeWhen:
      "The sign-in step, reached directly and from another site's sign-in button, admits the default identity on the current engine.",
  },
  {
    evidence: PLAYBACK_EVIDENCE,
    identity: "product-branded",
    inFrames: true,
    origin: "https://www.youtube.com",
    reason: PLAYBACK_REASON,
    removeWhen: PLAYBACK_REMOVE_WHEN,
  },
  {
    evidence: PLAYBACK_EVIDENCE,
    identity: "product-branded",
    inFrames: true,
    origin: "https://www.youtube-nocookie.com",
    reason: PLAYBACK_REASON,
    removeWhen: PLAYBACK_REMOVE_WHEN,
  },
  { ...FIRST_VISIT, origin: "https://ebay.com" },
  { ...FIRST_VISIT, origin: "https://www.ebay.com" },
  { ...FIRST_VISIT, origin: "https://signin.ebay.com" },
  { ...FIRST_VISIT, origin: "https://www.ebay.co.uk" },
  { ...FIRST_VISIT, origin: "https://www.etsy.com" },
];

/** The identity a top-level page at `url` gets. */
export function identityForUrl(url: string): BrowserIdentity {
  const origin = URL.parse(url)?.origin;
  return (
    identityExceptions.find((entry) => entry.origin === origin)?.identity ??
    "chrome"
  );
}

/**
 * The identity a frame on `origin` gets in another site's page, or null where
 * it follows that page.
 */
export function identityForFrameOrigin(
  origin: string | undefined,
): BrowserIdentity | null {
  return (
    identityExceptions.find(
      (entry) => entry.inFrames && entry.origin === origin,
    )?.identity ?? null
  );
}
