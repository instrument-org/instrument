# Mac native bridge

Studio reaches macOS frameworks Electron does not cover through a bridge in two halves, built from [`apps/studio/native/mac-helper`](../../apps/studio/native/mac-helper) and reached from JavaScript through one front door, [`apps/studio/src/electron-main/lib/mac-native.ts`](../../apps/studio/src/electron-main/lib/mac-native.ts). Neither half exists off macOS, and every caller treats `unsupported` as an ordinary answer.

## The two halves

| | Module (`instrument-mac.node`) | Helper (`instrument-mac`) |
| --- | --- | --- |
| Source | `native/mac-helper/addon/addon.m`, Objective-C over Node-API | `native/mac-helper/Sources/main.swift`, Swift |
| Runs | inside Studio's main process | as a child process, one command per call |
| For | what macOS keys to the app's own bundle: notification permission, and whether the app may control another app; and what the file browser asks of every folder it lists: packages, hidden entries, aliases, Finder icons, and whether a file is on the Mac by name only, kept by a cloud service (`isDataless`, its `SF_DATALESS` flag, answered at once rather than as a Promise); and what Open With asks of Launch Services: the app that opens a file or a URL scheme by default, every app that opens a file, and where the app with a bundle id is; and giving the output folder its icon; and every file the Finder's Copy put on the pasteboard, which Electron reads only the first of; and whether one of macOS's permission prompts is on screen (a window of UserNotificationCenter, named by the window list without the screen recording permission), which is how a look macOS holds is known to be waiting on the person; and what [the steps window](steps-window.md) needs to stand beside another app: where that app's windows are and whether it is in front (the same window list, by bundle id), and letting the card take a click without bringing Instrument forward (`preventActivation`, the one private AppKit call the module makes); and whether one of the app's windows is on the Space the person is looking at (`isOnActiveSpace`, answered at once), which picks the window a link from outside opens in | the user's data: Calendar, Reminders, Contacts, Photos, which iCloud Drive app folders the Finder shows, and the folders under Favorites in the Finder's sidebar, which the first launch pins in the Files sidebar; and Apple's Photos picker (`pick-photos`), shown in a window of the helper's own and copying what was chosen into a folder, which takes no Photos permission |
| Reached by | `mac-native.ts`, and the folder browser's listing ([`chat/finder-entries.ts`](../../packages/workspace/src/lib/chat/finder-entries.ts)) and thumbnails ([`file-thumbnails.ts`](../../apps/studio/src/electron-main/lib/file-thumbnails.ts)), Open With ([`file-open-target/resolve-darwin.ts`](../../apps/studio/src/electron-main/lib/file-open-target/resolve-darwin.ts)), the output folder's icon ([`output-folder-icon.ts`](../../apps/studio/src/electron-main/lib/output-folder-icon.ts)) and the cloud check before a workspace opens ([`dataless.ts`](../../apps/studio/src/electron-main/lib/dataless.ts)) | `mac-native.ts`, the Calendar, Reminders, Contacts and Photos apps' MCP server ([`lib/mac-apps/helper-apps.ts`](../../packages/workspace/src/lib/mac-apps/helper-apps.ts)), the folder browser's iCloud Drive listing ([`chat/icloud-drive.ts`](../../packages/workspace/src/lib/chat/icloud-drive.ts)), and the first launch's sidebar pins ([`system-sidebar.ts`](../../apps/studio/src/electron-main/lib/system-sidebar.ts)) |

Which half a capability belongs in is decided by whose identity macOS checks:

- **The app's own identity** goes in the module. Apple's notification center answers only for an app bundle, about that bundle. A child process has none, and asking from one raises an Objective-C exception that ends the process. The module guards against that, answering `unsupported` outside an app bundle (plain `node`, a test), because the same exception in the main process would take the app down.
- **What is asked too often for a process** also goes in the module, when it reads nothing privacy-guarded: the browser lists a folder every few seconds while it is open, and starting a process per listing would cost more than the answer. Open With is the same: a file grid asks for every type it shows, and Launch Services answers in a millisecond or two where an `osascript` interpreter took a few hundred. Work like this runs on a background queue, since Electron's JS thread is AppKit's main thread.
- **Privacy-guarded data** goes in the helper. macOS attributes a child's request to the app responsible for it, the one at the top of its process tree, so the prompt names Instrument and the grant covers every later call, from a task or from onboarding. A crash there costs one command, not the app.

Mail, Notes and Messages are in neither half: Apple offers no framework for their data, so their apps drive them through AppleScript the app ships, with what the agent passes reaching the script only as its `argv` ([agent-sandbox.md](agent-sandbox.md), the user's other apps). Messages' scripting cannot read conversations, so its history comes from Messages' own database, `~/Library/Messages/chat.db`, opened read-only with `node:sqlite` in the server ([`messages-history.ts`](../../packages/workspace/src/lib/mac-apps/messages-history.ts)); macOS protects that folder, and a refused read names the grant this Mac's macOS offers (the Messages folder under Files & Folders on 27.3 and later, Full Disk Access before it).

Photos is both. PhotoKit, through the helper, lists albums, finds photos by date, album, kind or favorite, copies them into a folder the chat may write to (`export_photos`, whose `to` the app-call path holds to the folder rules for writing), imports files the chat may read (`import_photos`, whose `files` it holds to the folder rules for reading), makes albums and adds photos to them or takes them out, and marks favorites; photos and albums are named by their PhotoKit `localIdentifier`, and since Photos has no address that opens one, their `link` is null. From macOS 27, PhotoKit's `extendedMetadata` answers a photo's caption, keywords and file name, which `find_photos`' `words` matches; the helper reads it only where it was built with macOS 27's SDK (`#if compiler(>=6.4)`), and otherwise refuses `words` and names `search`. PhotoKit has no search of what is in a picture, so `search` runs Photos' own through its scripting (`search for`), whose ids are PhotoKit's. That takes Automation of Photos, a second permission apart from the library's, named by the tool's `automation` arguments: before a search the app-call gate asks macOS about Automation once the library is allowed, opening Photos hidden first since macOS answers only for a running app, and the same macOS card goes up for it (`automation` on the ask), with macOS's own prompt beside it or, once refused, the way to Privacy & Security › Automation. A search refused or timed out anyway names `automation` in its refusal, which raises that card too. PhotoKit's read-write grant covers deleting, which no tool does: Photos asks the person itself before a photo is deleted, so a delete tool would add little.

Music is both too. The helper reads the library through the iTunesLibrary framework (playlists, and songs with plays, ratings and dates, each by the persistent ID Music's scripting uses), and since that framework has no way to say where the person stands, MusicKit's `MusicAuthorization` asks and answers for the same Media & Apple Music permission. Playing, pausing, skipping and adding songs to a playlist go through Music's scripting, which takes Automation of Music alone: those tools are marked `automation: true`, so the app-call gate asks macOS about Automation and not about the library before them.

## The Mac apps' MCP server

The agent reaches all eight through one MCP server the app ships, [`lib/mac-apps`](../../packages/workspace/src/lib/mac-apps), built as `out/main/mac-apps-server.js` and started per call like any local MCP app's server, by the manifest's `runtime: bundled` and the server it names (`package: apple-calendar`). The tools are TypeScript with Zod schemas, and wrap the helper's JSON commands and the scripts. A Mac app the built-in directory has scripts for is one more app on it, named by its entry's slug ([`bundled-apps.ts`](../../packages/workspace/src/lib/mac-apps/bundled-apps.ts)), each script a tool ([`app-scripts.ts`](../../packages/workspace/src/lib/mac-apps/app-scripts.ts)).

- **Who macOS asks about.** The server runs as Node from the app's own executable (`process.execPath` under `ELECTRON_RUN_AS_NODE`), a plain child of the app's main process, and starts the helper and `osascript` as plain children of its own (`backend.ts`). Nothing on the way disclaims responsibility, so the app stays the responsible process for the whole tree: the EventKit, Contacts and Automation prompts name Instrument, and the grants are Instrument's. A launcher that disclaimed (`responsibility_spawnattrs_setdisclaim`, as some third-party servers ship) would move the prompt and the grant to itself.
- **macOS refusing.** The helper's exit code 2, AppleScript's -1743, or an Apple Event that timed out (-1712, which is what one does while macOS's prompt is up) comes back as an `isError` result naming the app under `_meta["tryinstrument.com/macos-refusal"]` (`refusal.ts`). The `apps.call` capability asks macOS in its gate before the call and reads that key in its run after it (`capabilities/apps.ts`, `lib/apps/mac-app.ts`); either way the chat's macOS card goes up (`macosAppCard`) as the dispatcher's `card` outcome, which records it as a raised ask: `instrument app call` exits 2, a script gets `CardShown`, and the turn ends on the card.
- **Testing without the person's data.** `src/test/helpers/mac-apps-stand-in.ts` is the same server over a stand-in for the helper and the scripts, which the unit tests and the evals (`macApps` on a case) start in its place.

## Adding a capability

1. **Native side.**
   - In the module: add a block to `FUNCTIONS` in `addon.m`. It receives `done` and calls it once with a dictionary (or `@{@"error": …}`). `answer` runs it off the JS thread and resolves a Promise with the JSON.
   - In the helper: add a `case` to `main.swift` that `emit`s JSON or `fail`s with a sentence.
2. **A typed wrapper in `mac-native.ts`** that parses the JSON with a Zod schema before trusting it.
3. **A route in [`rpc/routes/mac.ts`](../../apps/studio/src/electron-main/rpc/routes/mac.ts)** when a page needs it. For the agent, a tool on the Mac app whose data it reads, in `lib/mac-apps` (`defineTool` and `runHelper`), which the app-call path gates as it does the rest of that app's.

Two Objective-C traps are worth knowing before the first change:

- **Booleans.** `@(a == b)` boxes a number, which JSON carries as `0` or `1`. Write `cond ? @YES : @NO`.
- **Deprecated aliases.** A Swift dictionary literal keyed by an enum traps at run time on a duplicate key, and some status enums keep a deprecated alias with the same value (`EKAuthorizationStatus.authorized` is `.fullAccess`). Map those with a `switch`.

## Building and packaging

`pnpm build:mac-helper` (run by `build:vite`, so every package build includes it) compiles both as universal binaries and puts them in `native/mac-helper/.build/bridge`, which is git-ignored:

- **The helper:** with `swift build`.
- **The module:** with `clang` against the [`node-api-headers`](https://www.npmjs.com/package/node-api-headers) package. Node-API is ABI-stable, so one build loads in any Electron, with no node-gyp and no per-version rebuild.

`mac.extraResources` in [`electron-builder.ts`](../../apps/studio/electron-builder.ts) copies both to `Contents/Resources/bin`. A checkout's `pnpm dev` loads them from the build directory, and runs without them when they have not been built.

The app's Info.plist names the reason for each guarded kind of data (`NSCalendars…`, `NSReminders…`, `NSContactsUsageDescription`, `NSPhotoLibraryUsageDescription`, `NSAppleMusicUsageDescription`). Without one, macOS refuses the access outright rather than asking. The app's and helpers' entitlements claim `com.apple.security.personal-information.calendars`, `…addressbook` and `…photos-library`, which the hardened runtime requires before EventKit, Contacts or PhotoKit answers.

## Testing

What runs where:

- **Anywhere:** the helper runs from a terminal, but macOS then asks on the terminal's behalf, not Instrument's.
- **The dev Electron:** loads the module, but answers as Electron's own bundle.
- **Only a packaged build launched through Launch Services** shows the real behavior: prompts naming Instrument, and grants that survive a relaunch. An app started from a terminal makes the terminal the responsible app.
- **Only a Developer ID signed build** shows notifications at all; Electron declines to show one from an unsigned app.
