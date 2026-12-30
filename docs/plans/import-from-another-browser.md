# Plan: import bookmarks and extensions from another browser

Status: open. The Chromium and Safari readers and their bookmark ops are built (`electron-main/browser-import/`), with a developer-mode probe (`debug.browserImportProbe`) that reads each browser's folder on the system the app runs on. Safari's has not been checked in the running app; the Chromium one is checked end to end on Windows and, in a production build, on macOS 26, where Chrome's folder reads with no pick, and on macOS 27, where it reads after one pick in the Open panel. The start page's Import row is built on them. Setup has no import step ([why](#not-in-setup)), and importing extensions or an export file, which only that step offered, is not built.

Someone arriving with years of bookmarks in Chrome should be able to bring them into Instrument's browser. There are two ways in, and the first is built:

- **Directly:** Instrument reads the browser's own files: bookmarks, and the list of its extensions. On macOS 27, and for Safari on every macOS, this takes one pick of the browser's folder in the Open panel.
- **From a file:** the person exports bookmarks from their browser and chooses the file. It works for every browser and needs no permission at all.

History, passwords, cards and addresses, open tabs, sign-ins (cookies) and the search engine stay out. History is more than the person needs on day one; the rest needs something Instrument doesn't have (a password store, autofill, a cookie Chrome's session binding would accept) or isn't worth a screen.

Import appears in one place, the browser start page's Import row. Import from setup, the Bookmarks page or Settings, and keeping up with Chrome after an import, are not planned.

## What ships

### The start page's Import row

The browser's start page (`web-start.tsx`, `BrowserImportRow`) has one row naming one browser, close under the No bookmarks panel and in the same place, above the history, once there are bookmarks: "Import bookmarks from Microsoft Edge", with × first, then the installed app's own icon (the "Open in" lookups in `file-open-target/`, a globe where there is none), and an Import button at the end.

- **Which browser.** The default browser where it is an installed browser in the table, else Chrome, else the first installed one in the table's order. No row where none is installed (`discover.ts`).
- **Profiles.** Import imports a browser's one profile with bookmarks. Where it has several, Import opens a menu of them, each with its name, its account's email and a ✓ once imported.
- **macOS 27, and Safari on every macOS.** The first Import opens the Open panel on the browser's folder, then goes on as above. The pick is kept in this computer's machine state, so later imports skip the panel; a read that fails forgets it.
- **Safari and chats.** Importing from Safari and connecting [its bookmarks and history](../architecture/mac-native-bridge.md) to chats open the same folder to Instrument, and are separate choices. Importing connects nothing, so chats still can't read Safari, and disconnecting the app leaves import working. Where the app's Connect already opened the folder, Import needs no panel, which it finds out only once Import is pressed. History is never imported.
- **When it goes.** The row stays, as the page fills in, until every profile with bookmarks is imported (kept per workspace on this computer) or the person closes it with ×, a dismissal that holds on every computer. A toast says how many bookmarks came over.

## Not in setup

Setup does not offer an import, and one is not to be built or proposed for it. A first screen about bookmarks tells people Instrument is a web browser, and each step in setup has to earn its place there. It may come back someday, so the developer-mode probe stays, and this is what was designed: a step before the apps step, so the apps step could suggest services found in the bookmarks.

- **The default browser first.** The step opens on the default browser (the same lookup "Open in" uses: `file-open-target/`, `rpc/routes/utils.ts`): its mark, "Import from Chrome", one Import button, and Use a different browser below. Skip records the step as answered.
- **The direct way.** Import opens the Open panel on the browser's parent folder with its folder selected, so the person clicks Open. Picking some other folder says so and offers the panel again.
- **Choose what to import.** Once the folder is readable, the step lists what is there: the bookmarks with their count, then each extension with a checkbox. An extension that can't work in Instrument (one that needs `webRequest` blocking or `declarativeNetRequest`, which Electron doesn't run, so every ad blocker) shows unchecked and disabled with "Doesn't work in Instrument".
- **Extensions** install fresh from the Chrome Web Store through the pieces `browser-view/extensions.ts` already has, with no prompt per extension. Their data doesn't come over, so a password manager asks the person to sign in again.
- **A different browser.** Browsers that can't be read directly (Firefox) get their export steps in their own menu names, then Choose File, which opens at Downloads. Chrome 157 names them **Bookmarks and lists › Open Bookmark Manager**, then **⋮ › Export bookmarks**. Brave matches Chrome. Edge has **Export favorites**, Firefox **Export Bookmarks to HTML**, and Safari **File › Export Browsing Data to File…**.
- **Apps still to set up.** Apps picked in the apps step that still need a macOS prompt or a sign-in show as one row under the side panel's Apps grid ("4 apps to set up", Set Up), which opens their list, until the last one is set up or removed.

## Sources

| Browser | Directly | From a file |
| --- | --- | --- |
| Chrome, Edge, Brave | `Bookmarks` (JSON), and the extensions in `Preferences`, in each profile | Bookmarks HTML |
| Vivaldi, Opera, Arc, Helium, Island, Chromium | The same files and formats, under their own folders | Bookmarks HTML, where the browser exports it |
| Firefox, Zen | Not offered | Bookmarks HTML |
| Safari | `Bookmarks.plist`, a binary property list with the Reading List in it. Its folder, `~/Library/Safari`, takes one pick in the Open panel on every macOS, and no Full Disk Access | The export zip's bookmarks HTML. Older Safari's File › Export › Bookmarks… writes the HTML alone |

- **Chromium family.** The formats are Chrome's, so a Chromium browser costs one row in the table. Ardia's table (`agent-reference get ardia`, `packages/import/ios/Core/Discovery.swift`) is a reference for the Mac folders, and for Opera, which keeps its profile at the folder's top level. Arc's sidebar (its pinned tabs and spaces) lives in a JSON file of its own and stays out. Its Chromium bookmarks come over like any other.
- **Extensions.** A Chromium profile's `Preferences` lists each installed extension under `extensions.settings` by its Web Store id, with its manifest's name and permissions, which tell whether it can work in Instrument.
- **One HTML parser covers every browser's export.** The format is the old Netscape bookmarks file, with folders as `<H3>` over `<DL>`. Each browser marks its toolbar folder its own way: `PERSONAL_TOOLBAR_FOLDER` in Chrome and Firefox, the `com.apple.FavoritesBar` id in Safari. Ardia's `NetscapeBookmarks.swift` is a reference for the cases.

## Where it lands

- **Where bookmarks go.** While Instrument's bookmarks bar is empty, the profile's bar goes onto it as it was. The rest, and everything once the bar has something on it, lands in a folder in All Bookmarks named for the browser ("From Chrome", "From Chrome (Work)" where the browser has more than one profile with bookmarks), so nothing mixes into what the person already has.
- **Bookmarks.** Bookmarks already have folders at any depth, under the bar's root and All Bookmarks (`shared/bookmarks.ts`). An import is a batch of `add` and `addFolder` ops through `applyBookmarkOpsFromMain` (`bookmarks/serve-bookmarks.ts`), with ids drawn from the source's own ids, so importing the same profile again adds only what is new, wherever the first import put it.
- **Safari's.** Favorites is the bar. Safari has no Other or Mobile root, so what it keeps beside Favorites goes in "From Safari" as it is: the person's own folders, bookmarks in none, and the Bookmarks menu's in a folder of that name. The Reading List goes there too, in a folder of its own, the way Chrome's Mobile bookmarks do; which items were read doesn't come over.

## Code

A module `electron-main/browser-import/`:

- `browsers.ts`: the browsers we know. For each one: its name, family, the app that is it on each system, and its data folder on each system. That's about a dozen rows, and one release channel per browser.
- `discover.ts`: the rows that are installed. On Windows, Linux and macOS 26 that is a data folder with a profile (`Default` or `Profile N`) holding a `Bookmarks` file, which leaves out folders holding only `NativeMessagingHosts`. On macOS 27, told by the system's version, it is the app found by its bundle identifier and a `stat` of `Local State` in its folder, which macOS answers with no prompt; nothing in the folder is listed or read before the pick. Safari is there where its app is, on every Mac, since macOS answers nothing about its folder. Profile names come from Chromium's `Local State` and Firefox's `profiles.ini`.
- **Not done: finding Chromium browsers by scanning for `Local State`.** Every Electron app writes one (about 35 matched on one developer's Mac, Slack, VS Code and 1Password among them). Requiring a profile's `Bookmarks` and `History` still let through an Electron app with a `History` file and a backup copy of Chrome's folder. And browsers that were uninstalled leave folders behind. A browser that isn't in the table still has the file way.
- `chromium.ts`, `safari.ts` (over the reader Safari's connected app uses, `@instrument-org/workspace/safari-library`), `netscape-html.ts`, `safari-export.ts`: one reader each, returning the same shape (a tree of folders and bookmarks, plus a Chromium profile's extensions), each tested against small fixture files written by the tests themselves.
- `apply.ts`: writes a result into the bookmarks store as ops and installs the chosen extensions.
- An RPC under `browserImport.*`: `offer`, `open` and `import` for the start page's row.

## Order

1. **Find out what macOS 27 asks.** On the macOS VM clone, try reading Chrome's and Firefox's folders from a fresh install. Do we get EPERM, a prompt, or nothing? And does picking the folder in an open panel grant access? Confirm there too that the signed app can `stat` `Local State` with no prompt, which so far has only been seen from a terminal. Ardia treats EPERM there as needing Full Disk Access, which is our hard line. If an open-panel pick doesn't grant access either, the direct way on a Mac is the panel itself ("Choose Chrome's folder"), or file-only.

   Probed on macOS 27.0.1 as an ad-hoc signed app with no grants: Chrome's, Brave's, Edge's and Firefox's profile folders are refused at once with no prompt (App Data Protection), and a per-app switch for it shows in Files & Folders only after that first refusal. Automation for Chrome is one prompt and then gives every tab's title and address.

   The open-panel pick grants access. With the same probe, picking `Google/Chrome` in an `NSOpenPanel` (opened on `Application Support`, so it is one click on Chrome and Open) let it list the folder and read `Local State`, `Default/Bookmarks`, `Default/History` and `Default/Preferences`, by the picked URL and by the plain path alike. The access outlasts a relaunch and a reboot, with no panel. Files & Folders then lists the app with a "Google Chrome" switch that reads off while reads succeed, so that switch does not show what the pick granted. The signed app's `stat` of `Local State` answers with no prompt.

   Checked again in a Developer ID preview build through Electron's `dialog.showOpenDialog`, with Chrome 158 holding a profile with bookmarks and two Web Store extensions: reading the folder before the pick fails with `EPERM` and macOS posts a "Data Access Blocked" notification naming the app, so the import reads nothing there before the pick. After picking `Google/Chrome`, the whole profile reads, and it still reads after the app relaunches. Given Chrome's folder as `defaultPath`, the panel opened on `Application Support` with `Google` selected, so the pick took two clicks before Import; opening it on `Google` instead is untried.

   The signed production build (3.1.4, Developer ID, notarized, installed from its DMG and run as a test copy) behaves the same on macOS 27.3, on a fresh clone with no earlier answers and Chrome 159 holding one profile with 3 bookmarks on the bar and 2 in Other bookmarks. The direct read fails with `EPERM`, with no dialog, only the "Data Access Blocked" notification. With `pick`, the panel shows `Application Support` with `Google` highlighted, but its location menu reads `Chrome`, and Import alone picks `Google/Chrome`: one click. The folder then reads in full (one profile, its name from `Local State`, 3 bar and 2 other bookmarks, one extension), reads again with no pick, and still reads with no pick after the app quits and relaunches. Applying the profile filed the 5 bookmarks under "From Chrome" in All Bookmarks, the Other bookmarks in a folder of their own inside it (7 ops). Files & Folders then lists the app with a "Google Chrome" switch that reads off, as with the probe app.

   On macOS 26.6 the browsers' folders are not protected. The signed production build (3.1.4, run as a test copy) read Chrome's folder with no pick and no prompt, while Chrome was running: four profiles with their names from `Local State`, bookmark counts and extensions with their skip reasons. Applying the first profile filed its 7 bookmarks and 5 folders under "From Chrome" in All Bookmarks. Dia's folder read the same way, as one profile with no `Bookmarks` file. Brave's, Edge's, Arc's, Vivaldi's and Chromium's folders held only `NativeMessagingHosts`, which apps such as password managers write there for their extensions whether or not the browser is installed, and read as no profiles. So on macOS 26 and earlier the folder is read directly, with no panel. On macOS 27 the panel comes first and nothing is read before it, since a refused read posts the "Data Access Blocked" notification; the app tells the two apart by the system's version, never by trying a read. The pick itself is unchecked on macOS 26.

   Chrome's AppleScript also reads bookmarks: `bookmarks bar` and `other bookmarks`, their `bookmark folder`s and `bookmark item`s (title and URL). One Automation prompt covers it; 444 bookmarks took 15 seconds read item by item. Right after Chrome launches it answers "Could not load bookmark model" until its bookmarks load, so a read retries. Creating a bookmark through it (`make new bookmark item`) crashes Chrome 158, which the import never needs.
2. The readers, the HTML parser and apply, with fixture tests. Done for Chromium and Safari (`chromium.ts`, `safari.ts`, `bookmark-ops.ts`); the HTML parser is not built.
3. The start page's Import row. Done.
4. Windows and Linux. Their folders have no prompt. `browsers.ts` names each browser's folder under `%LOCALAPPDATA%` on Windows and `~/.config` (`$XDG_CONFIG_HOME`) on Linux, for Chrome, Brave, Edge, Vivaldi and Chromium; Arc, Dia and Helium have none there until their layouts are checked.

   Checked on the Windows test host in a development build with Chrome, Edge and Brave installed and none running: each folder under `%LOCALAPPDATA%` reads with no pick, and so does every profile in it, with names from `Local State`, bookmark counts and extensions with their skip reasons (uBlock Origin as `manifestV2`, uBlock Origin Lite as `blocksRequests`). A fresh Edge profile reads as one profile with no bookmarks. With `pick`, Electron's `defaultPath` opens the Select Folder dialog inside `User Data`, so Import alone picks it, one click. Applying Chrome's first profile filed its 82 bookmarks under "From Chrome" in All Bookmarks. Linux is untested, and so is whether a running Chrome holds its files locked.

## Decided

- Import is on the browser's start page and not in setup ([why](#not-in-setup)).
- On macOS 27, and for Safari on every macOS, the direct way is the open-panel pick of the browser's folder: one dialog, bookmarks and extensions alike, and access that lasts. Chrome's AppleScript reads bookmarks alone and needs Chrome running, so it isn't used.
