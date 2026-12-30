# Password manager extensions in the in-app browser

**Status:** open, checked 2026-11-29 on Electron 45.2.3 with `electron-chrome-extensions` 4.10 (patched), against each extension's store build of that day, signed out of every account, on macOS; KeePassXC and Enpass end to end in the macOS test VM on a Developer ID build.

Fourteen password managers were installed through the store page and Studio's install dialog in a clean workspace. All fourteen install, keep their background worker up, and inject content scripts into an ordinary sign-in page (Passbolt declares none until it is set up). With the library fixes below, all but iCloud Passwords and Keeper reach their sign-in screen, or their "connect your app" screen, as in Chrome.

## Fixed in the library

Each of these was found by running the extension, fixed in the library's source in [`packages/electron-chrome-extensions`](../../packages/electron-chrome-extensions), and checked again in the app.

| Extension | What happened | Cause |
| --- | --- | --- |
| NordPass | Worker died at start | It wraps `chrome` in a Proxy whose `get` returns its own objects. The library froze `chrome`, and a Proxy over a frozen property may only return that property's value. The library's APIs are now accessors that cannot be redefined, which a Proxy may answer for and Chromium cannot replace. |
| NordPass | Popup spun forever once the worker was up | Its startup awaits `privacy.services.passwordSavingEnabled.get()`, and the library's stand-in returned `undefined`. Each setting now answers by callback and promise. |
| Norton | Its button did nothing | Freezing `chrome` had been what stopped Chromium putting its own bindings back over the library's (Chromium refreshes them when permissions change), so without the freeze Norton's worker got Electron's `tabs`, which has no `create`. The accessors above keep the library's in place. |
| Norton | Its button still did nothing | It calls `tabs.update(id, { active: true })` to bring up its sign-in tab, and Studio ignored an extension selecting a tab. Studio now shows that tab in its window (`selectTab` in [`extensions.ts`](../../apps/studio/src/electron-main/browser-view/extensions.ts)). |
| Norton | Its button did nothing once its sign-in tab was closed | It calls `tabs.get` on the tab it remembers, and the library answered `{ id: -1 }` for a tab that is gone where Chrome rejects; Norton then threw. `tabs.get` now rejects with Chrome's "No tab with id". |
| Proton Pass | Popup drawn 56px tall, then 25px wide | `tabs.getCurrent()` answered the active tab from a popup, where Chrome answers `undefined`, so Proton laid the popup out as a tab. Once that was fixed, the library shrank the popup to 25×25 after the page loaded, after its preferred size had already come, and Proton measures itself once on load. The popup now starts at the smallest size and keeps a preferred size that came while it loaded. |
| KeePassXC | Pairs with the app and finds the login, then fills nothing | Electron gives a message sender's tab only its id, address, title and audible state (`ElectronMessagingDelegate::MaybeGetTabInfo`), so `sender.tab.active` is always false, and KeePassXC fills only an active tab. The library now tells running workers each tab's window and whether it is shown, and fills both in on a sender's tab. |
| 1Password | Popup stuck on "Open 1Password" or a spinner after hours of use; one `1Password-BrowserSupport` helper left running per minute | Electron stops an idle extension worker even with a `connectNative` port open, and the library ended a helper only when the extension disconnected or the helper exited. Each wake opened a new helper and left the last. A port now keeps its worker running (`ServiceWorkerMain.startTask`), as in Chrome, and a helper ends with its worker, page, navigation or extension, at most 8 open per extension. Messages to a helper were also framed by string length rather than bytes, which broke any message with a non-ASCII character. See [extension-native-helpers.md](../follow-ups/extension-native-helpers.md). |
| 1Password | On a Mac that never had Google Chrome, read as having no desktop app while 1Password was installed and open, so the window never offered Connect and the extension could not reach its app | 1Password writes its helper's manifest for Chrome Beta, Dev and Canary, Edge's preview channels, Vivaldi, Arc and Firefox, and none for Chrome itself where Chrome has never run. The library and the connection check read only Chrome's own `NativeMessagingHosts` folders. On a Mac both now read the other Chromium browsers' folders after Chrome's (`getConfigSearchPaths` in the library, `manifestPaths` in [`extension-connection.ts`](../../apps/studio/src/electron-main/browser-view/extension-connection.ts)). Seen on two fresh installs on a macOS 27 test host with 1Password 8, and reported the same way against another Chromium browser. With the wider search, a signed build there reads 1Password as refusing this browser, offers Connect, and the extension opens 1Password's helper. On Linux 1Password writes Chrome's folder whether or not Chrome is there (below), so nothing more is read. |
| 1Password | On Windows the extension never reached the desktop app ("no helper at 1Password-BrowserSupport.exe"), and Connect put its steps up without opening 1Password ("could not open 1Password.exe") | 1Password's manifest on Windows names its helper with no folder, which Chrome reads from the manifest's own folder (`native_process_launcher.cc`, Windows only). The library and the connection check took the path as written. The check still answered, since Windows finds that name through an alias 1Password's package registers, so the window offered Connect over an extension that could not connect. Both now join such a path to the manifest's folder on Windows, and both read Edge's registry keys after Chrome's: 1Password 8.12 writes nothing at install and, at first launch, the manifest's place under the user's Chrome, Edge and Mozilla keys. Seen on the Windows test host, which has Chrome, in a build before and after: after, the extension opens the helper, and Connect starts 1Password when it is not running. Whether Chrome's key is written on a computer without Chrome is not known. |
| Bitwarden | Asks to be made the default password manager, and pressing Continue changed nothing | It checks `levelOfControl === "controlled_by_this_extension"` on the password and autofill settings. The in-app browser saves and fills nothing itself, so those settings answer as already the extension's, and off. The screen still shows once, as in Chrome, because `privacy` is an optional permission it asks for there; after Allow it goes to its sign-in. |

The library's own behavior, checked against Chromium rather than found through one extension:

| Area | What happened | Now, as in Chromium |
| --- | --- | --- |
| Event listeners | `removeListener` never removed anything: the library registered a wrapper and removed the original, and a function crossing the context bridge arrives as a new function each time anyway. A removed listener kept firing, once per `addListener`, so the common "remove yourself once the tab loads" listener piled up. `hasListener` and `hasListeners` threw. | The extension's own world keeps the listeners (`EventEmitter`, `api_event_listeners.cc`): each added once, a dispatch calls those there were as it began, one throwing does not stop the rest, and the context listens across the bridge only while it has one. |
| `tabs.remove` | Took the tab off the extensions' list while the app kept it open, so extension buttons failed in that tab ("Unable to get active tab"), and sent `tabs.onRemoved` for any id, real or not, then again when the tab closed. | Closes the tab through the window's own close (a page may ask first, and so may a chat whose agent is on it), answers once it has closed, fails with "No tab with id: N." on an unknown id, and `tabs.onRemoved` goes out once (`TabsRemoveFunction`). |
| `windows.remove` | Took an app window off the list while the app kept it open, breaking calls that mean the current window; `windows.onRemoved` went out twice for one that closed. | Closes the window as the person closing it does, which asks before stopping a chat; fails on an unknown id; `windows.onRemoved` once (`WindowsRemoveFunction`). |
| An extension unloading | Its pages stayed open, and one adding a listener threw an uncaught exception in main. | The app closes the extension's own tabs, as Chrome does for any unload but a crash (`CleanUpTabsOnUnload`); a page still open is ignored. |
| `permissions.request` | Any call put up a dialog, so a page could queue them without end. | A page is refused outside a user gesture with Chrome's "This function must be called during a user gesture" (`PermissionsRequestFunction`). A worker is let through: there is no user activation to read in one, and in Chrome an action click lends it one. |
| Extension buttons | Each mount of a window's action list added another `destroyed` handler to the window. | One per window. |
| `tabs.query` | `currentWindow` and `lastFocusedWindow` were ignored, so with two windows "the active tab here" answered one per window. | Both filter, the current window being the caller's (an action popup's own window), else the last focused (`GetCurrentWindowController`). |
| `windows.update`, `windows.create` | `focused: true` did nothing, and every window reported type `"normal"`. | A window on screen comes forward and an extension's own shows its tab (`WindowsUpdateFunction`); a popup window reports `"popup"`. |
| `contextMenus` | Items never reached a page's right-click menu. | They follow the page's own items, before Inspect Element (`RenderViewContextMenu`). |
| `sidePanel.setOptions` | Options for one tab were merged over the ones for every tab, and the ones for every tab were kept across launches. | A tab's own replace them, `enabled` defaulting to true; the ones for every tab last while the extension runs; only `setPanelBehavior` is kept (`SidePanelService`). |
| Action popups | A second press of the button reopened the popup: the press focuses the app window on mouse down, which closes the popup before the click arrives. Escape, another tab becoming active and the extension unloading left it open, and it came up as a white square while it took the page's size. | The press that closes it opens nothing (`suppress_next_release_` in `toolbar_action_view.cc`); unhandled Escape closes it (`extension_view_host.cc`), as do a tab switch in its window and an unload (`extension_popup.cc`); its button is drawn pressed while it shows; it comes up once the page has loaded and drawn at its size, over a background in the app's theme. |

`pnpm --filter @instrument-org/studio check:extension-runtime` runs each of these, and native messaging, in Electron against the library, with no app. Run it after changing the library.

### Reading the ground truth

The library is a reimplementation; Chromium is what an extension was written against. The `electron-chrome-extensions` reference is the library's source at its release. For Chromium, take the version from `chromium_version` in the Electron reference's `DEPS`, and read files at that tag, as `https://chromium.googlesource.com/chromium/src/+/refs/tags/<version>/<path>?format=TEXT` (base64). The API functions are under `chrome/browser/extensions/api/` and `extensions/browser/api/`, their schemas under `chrome/common/extensions/api/` and `extensions/common/api/`, and the event and binding machinery under `extensions/renderer/bindings/`. A depth-1 sparse clone of those folders, made with `--filter=blob:none`, is about 120 MB when a search across them is needed.


## Still not working

| Extension | What happens | Why |
| --- | --- | --- |
| iCloud Passwords (macOS) | "Couldn't connect to a helper application"; a key with a red X in fields | Apple's `PasswordManagerBrowserExtensionHelper` carries a parent launch constraint: the process starting it must be one of the browsers Apple lists by signing id and team, or hold `com.apple.developer.web-browser.public-key-credential`. Studio's main process is neither, so the kernel kills the helper at launch (`SIGKILL (Code Signature Invalid)`). A Developer ID build is killed the same way without that entitlement. The install dialog says so (`knownNotToWork` in [`extension-support.ts`](../../apps/studio/src/electron-main/browser-view/extension-support.ts)). |
| Keeper | Popup stuck on a spinner reading "missing ksjsui string" | Unknown. `chrome.browsingData` is also missing. |
| Enpass | Works, but shows "Connection Error" after a minute idle | Enpass talks to its app over a WebSocket on 127.0.0.1, not native messaging, and Electron stops the extension's worker about 45 seconds after its last event even while the socket is open; Chrome keeps it alive. Pressing the button reconnects with no new passcode. |

Where the library still differs from Chromium, found reading it against Chromium 156:

- Closing an extension's window sends `windows.onRemoved` before its tabs' `tabs.onRemoved`, and those carry `isWindowClosing: false`; Chrome sends each tab first with `true` (`tabs_event_router.cc`).
- Ports (`runtime.connect`, `connectNative`) use a simpler event class than `chrome.events`: a listener can be added twice, one that throws stops the rest, and removing one during dispatch skips the next. A port fires its own `onDisconnect` when the extension calls `disconnect()`, which Chrome's does not (`gin_port.cc`), and a port the host side closed sets no `runtime.lastError`.
- Event filters are ignored: a `webNavigation.onCompleted` listener with a `url` filter hears every page, where Chrome filters (`event_emitter.cc`, `api_event_listeners.cc`).
- On purpose: a worker's `permissions.request` goes through without a user gesture, and an extension may have at most 8 native helpers open.

Smaller gaps: `contextMenus.update` is not implemented by the library (1Password and KeePassXC log it on every update), `gcm` and `bookmarks` are missing for RoboForm, and `declarativeContent` for iCloud Passwords, which guards its use. LastPass throws `document is not defined` on its install path after a platform check that lists Electron; its popup and field icon work regardless. KeePassXC's worker registers its message listener only after five awaits at startup, so the page message that wakes a stopped worker gets "Receiving end does not exist", as it would in Chrome; the next one is answered.

Every one of them asks for `webRequest`, so each is affected by [extension-request-rules-never-run.md](extension-request-rules-never-run.md): HTTP sign-in prompts are not filled by the extension, and an extension that notices a submitted form from its requests (Bitwarden, Dashlane, KeePassXC) offers to save a new login only when its page script catches the submit.

## Desktop apps

| Extension | Its app | Takes Instrument? |
| --- | --- | --- |
| 1Password | Needed for unlock with the app and Touch ID | Only after Add Browser, which Studio detects and explains |
| iCloud Passwords | Needed | No (above) |
| KeePassXC | Needed | Yes. The app asks once to name the connection, then per site to allow its entries |
| Enpass | Needed; the free tier asks for an email address and a code | Yes, after "Unknown Browser… Do you allow Enpass to connect?" and a one-time passcode shown in the extension |
| Bitwarden, Proton Pass, RoboForm | Optional | Not checked |
| LastPass, NordPass, Norton, Keeper, Dashlane, Zoho Vault, Passbolt | None | Everything happens in the extension |

On this evidence the install dialog stays quiet about a gap unless the extension's main job is known not to work; the Extensions page lists the rest under a folded line.

### 1Password on a Mac, signed in

Seen on a Mac with 1Password 8.12.48 signed in and unlocked, on a Developer ID preview build:

- A browser added under Settings › Browser covers every build from the same signer. With Instrument already added, a preview build with a bundle id of its own read as connected with no steps, and its helper stayed up. With that entry removed, the same build read as refused.
- From refused, Connect put the steps card up beside 1Password, and it followed each window 1Password opened. After Add Browser with the preview chosen, the build read as connected within a minute.
- Not checked: unlock and fill from the extension afterward, and whether an entry still works once the app it was added from is gone.

### 1Password on Linux

Seen on the Linux test host (Ubuntu 26.04, arm64, no Chrome installed) with 1Password 8.12.48 from its archive, signed out:

- 1Password's first launch writes its helper's manifest for every browser it knows, Chrome's own folder included (`~/.config/google-chrome/NativeMessagingHosts`), whether or not the browser is installed. So the connection check finds it with the two folders it reads there. The manifest's `path` is whole, `/opt/1Password/1Password-BrowserSupport`, with the app beside it as `1password`.
- The helper refuses Instrument and exits with code 1. The window says "Sign in to 1Password", with the extension's own sign-in as the way on, and offers no Connect: `desktopAppSteps` has no steps for Linux, since 1Password has no Add Browser there.
- 1Password's own way to take another browser on Linux is a line naming the browser's program in the root-owned `/etc/1password/custom_allowed_browsers`. With the preview's program name added and 1Password started again, the helper stayed up instead of exiting, and the check still read the reply as a refusal. Whether that is the signed-out app, or a rule about where the program is installed, is not known.

## Still to check

- With an account: field fill, save after submit and the popup's generator, for Bitwarden, LastPass, Dashlane, Zoho Vault, Norton, RoboForm, NordPass and Proton Pass.
- 1Password in a packaged build, signed in: unlock through the desktop app, field fill from the inline menu, and a site with a passkey in 1Password. Every page gets `Permissions-Policy: publickey-credentials-get=()`, so a passkey request 1Password hands on to the browser is refused.
- KeePassXC filling on a build carrying the sender fix.
- Bitwarden's optional unlock through its desktop app.
- On Windows: 1Password past its sign-in screen (Add Browser needs an account), a computer without Chrome, and every extension but 1Password. iCloud Passwords talks to iCloud for Windows there.
- On Linux: whether 1Password takes Instrument through `custom_allowed_browsers` once signed in (above), and every other extension's desktop app. `appPathOf` in `extension-connection.ts` takes the first of an app's program names beside its helper, which is the Windows one, so `openDesktopApp` could not open 1Password there; nothing calls it on Linux while the window offers no Connect.
