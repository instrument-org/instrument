# Chromium waits for the Mac's location permission and never asks for it

A page's `navigator.geolocation` in Electron on a Mac times out with no prompt, even when the session's permission handler grants it. It looks as though Electron has no location at all, and its docs say it needs a paid Google key (`GOOGLE_API_KEY`). On a Mac it needs neither: Chromium reads the position from Core Location, once macOS has let the app have it.

**The cause.** Chromium's provider sees "nobody has answered yet" and waits for that to change. In Chrome the browser's own UI asks macOS (`RequestSystemPermission`); Electron never calls it. So an app that wants location for its pages asks macOS itself, in its own process, since the answer belongs to the app bundle: `locationAccess` in [`addon.m`](../../apps/studio/native/mac-helper/addon/addon.m), called before the page's request is granted ([`page-location.ts`](../../apps/studio/src/electron-main/browser-view/page-location.ts)). Chromium hears the answer without a restart.

**What it was measured on.** Three copies of a small Electron 46.0.0-beta.7 app in a clean macOS 27.3 VM, signed with the hardened runtime, each granting the page's request:

| | macOS's prompt | The page |
| --- | --- | --- |
| Asks nothing of macOS | never | times out |
| Asks macOS first | "would like to use your current location" | macOS answers allowed, and the request goes on to look for a position |
| Asks macOS first, without the `com.apple.security.personal-information.location` entitlement | never | waits, with no error anywhere |

The entitlement is a hardened-runtime one, so no provisioning profile has to grant it. `NSLocationUsageDescription` in `Info.plist` is what the prompt quotes.

**Where it still finds nothing.** Core Location places a Mac by the Wi-Fi networks around it. With Wi-Fi off, or in a VM, Chromium falls back to Google's network service, which does need the key, and the page gets `POSITION_UNAVAILABLE`. Linux has only that service, so a page there is refused without asking. Windows uses the system's own location service, with no key: on a Windows 11 PC with location turned off for the account, a granted page got `POSITION_UNAVAILABLE` at once, and the system's own `Geolocator` was refused there too. A PC with it turned on has not been tried. Chromium also holds a request back while its page is hidden, so a covered window or a screen that is off looks like a request that never came.

**To check at an Electron upgrade.** Electron may start asking macOS itself, which would make ours the second ask rather than a break: macOS shows its prompt once.
