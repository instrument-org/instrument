# Whether the in-app browser can ship with Widevine

**Status:** open · **Check after:** 2027-01-19, or when castLabs publishes a stable Electron 46 build, once the app itself is on stable Electron 46 · **Last checked:** 2026-12-26

## What we're waiting to learn

Whether Instrument can play protected audio and video (Spotify, Netflix) without falling behind on Electron releases. Stock Electron has no Widevine module, so those sites load and then refuse to play. castLabs publishes Electron builds that have it (`castlabs/electron-releases`, tags ending `+wvcus`), and using one means taking Electron from them, at their pace.

What is known:

- **Spotify plays.** A signed and notarized macOS preview on castLabs' 45.5.0 played it with no signature from castLabs. Windows and Linux builds passed the smoke test and were not tried on a protected site.
- **Stricter video services need more.** They are expected to ask for castLabs' own signature on the app (VMP, through their EVS service). EVS refused the app's Electron fuses and accepted a set with `RunAsNode` and `NODE_OPTIONS` both off. The app runs its own binary as Node for the records copier and the quit watchdog, among others, so those would need another Node first. Netflix itself was never tried.
- **castLabs runs behind Electron.** On 2026-12-26 its newest builds were 45.5.0 and 46.0.0-alpha.15, both from 2026-12-03, when Electron had 45.8.2 and 46.0.0-beta.7. A security release of Electron would wait on theirs.

Not checked: the license terms for shipping the module, EVS's limits, and what each service allows on a browser like this one.

## The signal

- A castLabs release tagged `v46.x.y+wvcus` that is not a prerelease, and how many days it came after the Electron release of the same version.
- Problem reports of a site that will not play audio or video.

## Where to look

castLabs' releases on GitHub beside Electron's own; the problem reports.

## What each answer means

- **A stable 46 build within about two weeks of Electron's:** read the license and EVS terms, put it in a preview build, run the pages from [the container recalc crash](electron-container-recalc-crash.md) against it, then try Spotify and Netflix on macOS and Windows. Shipping it for Spotify alone is a decision of its own, apart from the fuse change video needs.
- **No stable 46 build, or one that trails by longer:** stay on stock Electron, note the gap here and move the date to the next Electron major.
- **Terms that rule out shipping it:** close this and record why in `docs/decisions/`.
