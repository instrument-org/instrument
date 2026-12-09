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
  /** The narrowest scope that works: one origin, scheme and host. */
  readonly origin: string;
  /** What fails on this origin under the default identity. */
  readonly reason: string;
};

/**
 * Every origin the in-app browser presents another identity to. A page
 * navigated to one of these, top level, takes the entry's identity in its
 * headers and in `navigator`; everything else is `chrome`.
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
];

/** The identity a top-level page at `url` gets. */
export function identityForUrl(url: string): BrowserIdentity {
  const origin = URL.parse(url)?.origin;
  return (
    identityExceptions.find((entry) => entry.origin === origin)?.identity ??
    "chrome"
  );
}
