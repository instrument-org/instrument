# Whether Electron has fixed the container recalc CHECK that kills renderers

**Status:** open · **Check after:** 2027-01-05, when Electron 46 stable is due · **Last checked:** 2026-12-26

## What we're waiting to learn

The app is on Electron 46.0.0-beta.7, which does not crash this way, until 46 is stable. Electron 45.8.1 and later (the app was on 45.8.2 from 4d593d880) carry a Chromium security backport, `patches/chromium/cherry-pick-0eaf4124b068.patch`, that turns `DCHECK(!GetStyleEngine().SkippedContainerRecalc())` in `Document::UpdateStyleAndLayoutTree` into a `CHECK`. A page with a size container (`container-type`) inside an element that is `content-visibility: hidden` or `auto`, or that is both itself, can then kill its renderer on a style read (`checkVisibility`, `getAnimations`, `getComputedStyle`): `render-process-gone reason=crashed exitCode=5`, `EXC_BREAKPOINT` in `blink::Document::UpdateStyleAndLayoutTree`. Upstream: electron/electron#56405, with a compact repro.

In the app it shows as an in-app browser page loading again by itself, often as a sleeping guest wakes, since waking fires the page's `visibilitychange` handler. The app window died this way too: a tab, tab group or side tab behind the one up is `content-visibility: hidden` (`skip-contents` in `globals.css`), and its screens hold `@container` elements. Opening a second tab group of Files tabs ended the window in 8 of 8 tries on a production build. `skip-contents` therefore also gives everything inside it `container-type: normal` while it is hidden, after which 0 of 8 tries did, each opening more tabs and most switching between every group while a script read styles in the hidden ones; `kept-screens.browser.test.tsx` checks that a hidden group holds no container. The rule adds no work to a tab group switch: 218 elements restyled and 4 layouts with and without it. The Markdown editor's blocks are `content-visibility: auto` and are not covered.

Measured on macOS arm64 with small pages that keep inserting, restyling, scrolling and reading style, six seeds a shape:

| Shape | 45.8.2 | 45.8.0 |
| --- | --- | --- |
| Containers alone, or `content-visibility` alone | 0 crashed | not run |
| Container inside `hidden` | 6 of 6 | 0 of 6 |
| Container inside `hidden`, toggled as tabs are | 2 of 6 | not run |
| Container inside `auto` | 5 of 6 | not run |
| Container around `hidden` or `auto`, or beside it | 0 crashed | not run |
| Container inside `hidden`, with `container-type: normal` while hidden | 0 of 6 | not run |

A single insert and read does not crash, so a short static repro passing says nothing. Going back to 45.8.0 was weighed and not taken: it drops that Chromium update's security fixes, one rated Critical.

How common it is, measured 2026-12-21 on 45.8.2: 223 sites loaded signed out (113 domains from real in-app browser history, 110 popular public sites), each scanned for an element with both properties (not for a container inside a `content-visibility` element, which crashes as well), then hidden and shown, restyled, scrolled and probed with `checkVisibility`, `getAnimations` and `getComputedStyle` on every element. One site (expedia.com) has the combination and none crashed. The crash needs elements a script inserts while their contents are skipped, followed by style reads, which is what a signed-in web app with virtualized lists does; the sweep reached none of those, so it bounds neither the nested shape nor apps like PostHog.

Electron 46.0.0-beta.7 (Chromium 160, Node 26.15.1) carries the same patch and does not crash. Measured 2026-12-26 on macOS arm64 in bare Electron with hidden windows, the upstream repro read three ways (`checkVisibility`, `getComputedStyle`, `getAnimations`; 3 runs each) and pages that keep changing (6 seeds a shape):

| Page | 45.8.0 | 45.8.2 | 46.0.0-beta.7 |
| --- | --- | --- | --- |
| Upstream repro | 0 of 9 | 9 of 9 | 0 of 9 |
| Container inside `hidden`, inside `hidden` toggled, inside `auto` | 0 of 18 | 18 of 18 | 0 of 18 |

What in 46 avoids it is not known, so each later 46 build is measured again rather than assumed.

## The signal

- Electron 46 stable, and whether the upstream repro still survives on it.
- Notes or `patches/chromium` in any release that change that `CHECK`, or that close electron/electron#56405.
- `render-process-gone ... reason=crashed exitCode=5` lines in `main.log`, counted against `guest awake` lines, and crash reports with that stack.

## Where to look

Electron's releases and #56405; `main.log` in the app's userData `logs/`; the problem reports for renderer crashes.

## What each answer means

- **46 stable survives the repro:** move Electron to it, with the Node pin `check:electron-node-version` asks for, and close this.
- **46 stable crashes:** stay on the beta that survives and report it on #56405. Whatever the answer, the app window's hidden tabs stay covered by `skip-contents`, and anything else in the window that skips its contents holds no size container, until the `CHECK` itself is gone.
