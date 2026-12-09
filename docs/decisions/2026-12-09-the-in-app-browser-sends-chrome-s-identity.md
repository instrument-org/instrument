# The in-app browser sends Chrome's identity

Date: 2026-12-09

## Context

The in-app browser named itself on every page: the app's product token in the User-Agent and the app's brand beside `Chromium` in the client hints. One sign-in service accepts only a browser that names itself, and that was why the token was there. A site that allowlists browsers by name refused the token, and the app could not be used there at all.

A controlled comparison on Electron 45 (Chromium 156) loaded about 600 reachable sites twice under each identity, alternating within minutes, with a headless Chrome as a control. Chrome's own identity loaded everything the named one loaded, and the site that refused the token. No site refused it where the named identity loaded. On the sign-in service, every flow measured (direct, and through other sites' sign-in redirects and popups) passed with the named identity on its one origin, and failed without it.

## Decision

Every page gets the identity stock Chrome sends for this engine: the reduced UA with no product token, and the engine's own `Chromium` brands. One list of exceptions gives the named identity to the origins it lists, each with its reason, evidence and removal condition; its one entry is that sign-in origin. The identity is decided per top-level navigation by the origin it goes to, in the headers at each request and redirect hop, and in the page before the document commits ([Browser identity](../architecture/in-app-browser.md#browser-identity)).

This is what other Chromium and Electron browsers settled on. Brave's UA is byte-identical to Chrome's and its brands name Brave and Chromium; Vivaldi dropped its token from the UA in 2019; Min, Ferdium and Station each show Chrome's UA everywhere and change it on the same sign-in origin alone.

What was weighed and turned down:

- **The named identity everywhere, with Chrome's UA on a list of sites that refuse it.** It keeps the app's name visible, but every site that allowlists by name needs an entry found by someone being refused, which is the list Vivaldi gave up on.
- **Brave's per-site list, which sends a `Google Chrome` brand.** Measured on its sites, it never loaded a page the `Chromium` brands did not, and claiming Google Chrome from a runtime without Chrome's product layer is a claim a site can check.
- **Chrome's UA with a page-side `window.chrome` to look like Chrome.** A disguise in the page is the most checkable signal there is.
- **Switching the UA with `webContents.setUserAgent` or in `will-navigate`.** Both cancel or reload the navigation under way, which breaks a cross-origin form POST into a sign-in page.

## Consequences

A page from a listed origin and the page before it name different browsers, which is what Min, Ferdium and Station have shipped for years. The list is rechecked on every Electron upgrade, and an entry goes when the default passes there. Out-of-process iframes still report Electron's own UA in the page, as they did before.
