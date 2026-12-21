# Whether Electron has fixed the container recalc CHECK that kills renderers

**Status:** open · **Check after:** 2026-12-28, or at the next Electron 45 release · **Last checked:** 2026-12-21

## What we're waiting to learn

Electron 45.8.1 and later (the app moved to 45.8.2 in 4d593d880) carry a Chromium security backport, `patches/chromium/cherry-pick-0eaf4124b068.patch`, that turns `DCHECK(!GetStyleEngine().SkippedContainerRecalc())` in `Document::UpdateStyleAndLayoutTree` into a `CHECK`. A page whose element is both a size container (`container-type`) and `content-visibility: auto` can then kill its renderer on a style read (`checkVisibility`, `getAnimations`, `getComputedStyle`): `render-process-gone reason=crashed exitCode=5`, `EXC_BREAKPOINT` in `blink::Document::UpdateStyleAndLayoutTree`. Upstream: electron/electron#56405, with a compact repro.

In the app it shows as an in-app browser page loading again by itself, often as a sleeping guest wakes, since waking fires the page's `visibilitychange` handler. The app window's own layouts (hidden tabs under `content-visibility: hidden`, containers inside `content-visibility: auto` blocks) did not crash under the same repro shape. Going back to 45.8.0 was weighed and not taken: it drops that Chromium update's security fixes, one rated Critical.

How common it is, measured 2026-12-21 on 45.8.2: 223 sites loaded signed out (113 domains from real in-app browser history, 110 popular public sites), each scanned for an element with both properties, then hidden and shown, restyled, scrolled and probed with `checkVisibility`, `getAnimations` and `getComputedStyle` on every element. One site (expedia.com) has the combination and none crashed. In controls the crash needs the combination on elements a script inserts while they are offscreen, followed by a style read, which is what a signed-in web app with virtualized lists does; the sweep reached none of those, so it bounds the signed-out web, not apps like PostHog.

## The signal

- An Electron 45 release whose notes or `patches/chromium` change that `CHECK`, or that closes electron/electron#56405.
- `render-process-gone ... reason=crashed exitCode=5` lines in `main.log`, counted against `guest awake` lines, and crash reports with that stack.

## Where to look

Electron's releases and #56405; `main.log` in the app's userData `logs/`; the problem reports for renderer crashes.

## What each answer means

- **A fixed release ships:** move Electron to it (with the Node pin `check:electron-node-version` asks for), and run the upstream repro against the new binary to confirm it no longer crashes.
- **No fix, crashes stay rare:** leave it and move the date.
- **No fix, and the app window itself crashes this way:** find the element in our CSS that is both a size container and `content-visibility: auto` and change it, or weigh 45.8.0 again.
