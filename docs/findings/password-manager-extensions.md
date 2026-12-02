# Password manager extensions in the in-app browser

**Status:** open, checked 2026-11-29 on Electron 45.2.3 with `electron-chrome-extensions` 4.10 (patched), against each extension's store build of that day, signed out of every account, on macOS; KeePassXC and Enpass end to end in the macOS test VM on a Developer ID build.

Fourteen password managers were installed through the store page and Studio's install dialog in a clean workspace. All fourteen install, keep their background worker up, and inject content scripts into an ordinary sign-in page (Passbolt declares none until it is set up). With the library fixes below, all but iCloud Passwords and Keeper reach their sign-in screen, or their "connect your app" screen, as in Chrome.

## Fixed in the library patch

Each of these was found by running the extension, fixed in `patches/electron-chrome-extensions@4.10.0.patch`, and checked again in the app.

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
| Bitwarden | Asks to be made the default password manager, and pressing Continue changed nothing | It checks `levelOfControl === "controlled_by_this_extension"` on the password and autofill settings. The in-app browser saves and fills nothing itself, so those settings answer as already the extension's, and off. The screen still shows once, as in Chrome, because `privacy` is an optional permission it asks for there; after Allow it goes to its sign-in. |

## Still not working

| Extension | What happens | Why |
| --- | --- | --- |
| iCloud Passwords (macOS) | "Couldn't connect to a helper application"; a key with a red X in fields | Apple's `PasswordManagerBrowserExtensionHelper` carries a parent launch constraint: the process starting it must be one of the browsers Apple lists by signing id and team, or hold `com.apple.developer.web-browser.public-key-credential`. Studio's main process is neither, so the kernel kills the helper at launch (`SIGKILL (Code Signature Invalid)`). A Developer ID build is killed the same way without that entitlement. The install dialog says so (`knownNotToWork` in [`extension-support.ts`](../../apps/studio/src/electron-main/browser-view/extension-support.ts)). |
| Keeper | Popup stuck on a spinner reading "missing ksjsui string" | Unknown. `chrome.browsingData` is also missing. |
| Enpass | Works, but shows "Connection Error" after a minute idle | Enpass talks to its app over a WebSocket on 127.0.0.1, not native messaging, and Electron stops the extension's worker about 45 seconds after its last event even while the socket is open; Chrome keeps it alive. Pressing the button reconnects with no new passcode. |

Smaller gaps: `contextMenus.update` is not implemented by the library (1Password and KeePassXC log it on every update), `gcm` and `bookmarks` are missing for RoboForm, and `declarativeContent` for iCloud Passwords, which guards its use. LastPass throws `document is not defined` on its install path after a platform check that lists Electron; its popup and field icon work regardless. After KeePassXC disconnects, its `keepassxc-proxy` stays running beside the next one. KeePassXC's worker registers its message listener only after five awaits at startup, so the page message that wakes a stopped worker gets "Receiving end does not exist", as it would in Chrome; the next one is answered.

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

## Still to check

- With an account: field fill, save after submit and the popup's generator, for Bitwarden, LastPass, Dashlane, Zoho Vault, Norton, RoboForm, NordPass and Proton Pass.
- KeePassXC filling on a build carrying the sender fix.
- Bitwarden's optional unlock through its desktop app.
- Windows and Linux, where iCloud Passwords talks to iCloud for Windows and the desktop apps' rules on browsers differ.
