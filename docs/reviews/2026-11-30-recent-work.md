# Recent work since the safety and security review

Reviewed: `2298a3f8a..b4a8bc24c` (316 commits; 867 files changed, 39,006 insertions and 14,522 deletions).

A general review of everything landed since `2026-11-27-safety-and-security.md` stopped. Readers worked blind with `REVIEW.md`, one per area: the workspace package with `shared`, `ai-gateway` and the just-bash patches; Studio main with the native helper and the Electron patches; the renderer outside `components/window/`; and `components/window/`. Every finding below was re-traced at `b4a8bc24c` before it was written. A was confirmed by running a probe against `unsandboxedOperandRefusal`; the rest are static traces, and K rests partly on how Chromium blocks in `window.print()`, which nobody ran. The history check found no declined finding, `Rejected:` trailer or decision record that any of these reverses.

Findings are ordered by severity: S1 fix now (containment, data, privacy or correctness live in shipping code), S2 fix soon (a real defect with a bounded trigger, or cheap hardening), S3 worth doing, S4 note only.

## Findings

### A. A folder above one of the chat's folders, the home folder included, counts as writable for the app's own writes

- Status: fixed
- Severity: S1
- Where: [workspace-fs-layout.ts:1233](/packages/workspace/src/lib/workspace-fs-layout.ts#L1233), [context.ts:124](/packages/workspace/src/lib/capabilities/context.ts#L124), [cdp-bridge.ts:416](/packages/workspace/src/logic/server/routes/cdp-bridge.ts#L416)
- What: `outsideFolderRefusal` answers "allowed" for any folder that has a mount below it, for writes as well as reads; the shortcut is there so a shell can walk down to a mount. `writableFolder` (Photos' `export_photos` `to`, from `8cfb4da7d`) and the browser bridge's `mayUseFiles` (`Browser.setDownloadBehavior`'s `downloadPath`, from `08d05a537`) are the first callers to approve a whole folder for a program outside every sandbox to fill, and both inherit it. The shortcut returns before the rules are read, so it holds whatever they say, a folder set to Never included. Since the work folder is under `~/.instrument/work/`, `~` and `~/.instrument` always qualify, and so does every folder above a project or attached folder (`~/Documents` for an attached `~/Documents/Taxes`). A probe with the default rules, the work folder at `home/.instrument/work/ws/chat`, returned allowed for a write to `home` and refused for `home/Notes` and `home/.claude`. So `export_photos` with `to: "$HOME"` writes into the home folder with no card, and a program the agent runs can point the bridge's downloads at `~` or `~/Documents`. The whole-home and single-file home cards (`d788e5996`) change none of this: a chat granted the home folder could write there anyway, and one that was not is let in by the shortcut.
- Fix: these two callers accept a folder only when it is inside a mount or the rules allow it; the above-a-mount shortcut applies to reads alone (an `op === "read"` guard on that branch, or a flag the shell passes).

### B. The work-folder link hardening missed three writes and one delete the app makes as itself

- Status: fixed
- Severity: S2
- Where: [web-fetch.ts:160](/packages/workspace/src/tools/web-fetch.ts#L160), [tool-result-clearing.ts:657](/packages/workspace/src/lib/tool-result-clearing.ts#L657), [trash-chat.ts:116](/packages/workspace/src/lib/trash-chat.ts#L116)
- What: `972c14e83` made versions, downloads, the bash spill and the background log refuse a work folder (or a folder in it) that the agent swapped for a link. `web_fetch`'s spill and the cleared-result save still `mkdir` and write `tool-output/<part>.txt` following links (`wx` only refuses a link as the last part), so a background process that swaps `tool-output` for a link to a refused folder gets the next fetched page written there, with text the web server chose. Trashing the chat runs `rmrf(<work>/node_modules)` through a linked work folder, deleting a real `node_modules` wherever it points.
- Fix: `ownWorkFolder(dir, { make: true })` and `O_NOFOLLOW` as [bash.ts](/packages/workspace/src/tools/bash.ts) does for its spill; trash-chat checks the work folder with `ownWorkFolder` before removing anything.

### C. Typing anywhere in the window lets a page in any tab open another app

- Status: fixed
- Severity: S2
- Where: [external-app-links.ts:94](/apps/studio/src/electron-main/browser-view/external-app-links.ts#L94), [guest-session.ts:184](/apps/studio/src/electron-main/browser-view/guest-session.ts#L184)
- What: `524e63434` counts a click or key press in the window's own page (chat, sidebar, address field) as consent for every tab guest in that window, shown or not and whatever it is loading. A page parked in a background tab that fires `zoommtg://` on a timer gets through each time the person types in the chat: an "Open Zoom?" sheet pops up while they type, and for a site they once told to always open that app, the app launches with no sheet. The file's own comment ("a page left open cannot do it later on its own") no longer holds.
- Fix: count window input only for a guest whose current load started after that input (the launch page the click opened), and only while it is shown.

### D. Windows Open With still runs `reg` by bare name

- Status: fixed
- Severity: S2
- Where: [windows-open-with.ts:85](/apps/studio/src/electron-main/lib/windows-open-with.ts#L85), [windows-open-with.ts:115](/apps/studio/src/electron-main/lib/windows-open-with.ts#L115)
- What: `8f17f7943` and `4081e7570` moved every Windows system program to its System32 path, for the reason their message gives: a bare name is looked up in the working folder first. This file was missed. `settleOpenWith` ([velopack.ts:93](/apps/studio/src/electron-main/lib/velopack.ts#L93)) runs `reg query` a few seconds into every launch and `reg import` when the entry needs rewriting, so an app started from Open With in Downloads, with a `reg.exe` the agent left there, would run it outside the sandbox. That Windows starts the app with the file's folder as its working folder is not verified.
- Fix: `windowsSystemProgram("reg")` at both calls.

### E. "Choose files…" on a folder card a task raised stops the task and answers the chat instead

- Status: fixed
- Severity: S2
- Where: [permission-asks.tsx:431](/apps/studio/src/client/components/permission-asks.tsx#L431), [message.ts:288](/packages/workspace/src/rpc/routes/message.ts#L288), [asks.ts:835](/packages/workspace/src/lib/chat/asks.ts#L835)
- What: the button shows on any folder card this computer owns and never looks at who is waiting on it. The picked files go as a message to the chat's own conversation, and the server then `dismissAsk`s the card, taking every waiting session off as a Stop, waking none. `ask_permission`, unlike `pick_files`, `choose` and `connect_app`, has no refusal for tasks. So when task t1 asks for `~/Documents/Taxes` and the person chooses files on its card, t1 is dropped and never hears of the files, and the chat's agent reads a note about a card it never put up. From `8a3eb4668` with `a0810b20c`.
- Fix: offer the button only when every asker is the chat's own session, or send the picked message to the asking session and dismiss only its entry.

### F. Messages joins two people whose numbers share a seven-digit tail

- Status: open
- Severity: S3
- Where: [messages-people.ts:40](/packages/workspace/src/lib/mac-apps/messages-people.ts#L40)
- What: `sameHandle` treats one number of seven or more digits as the same person as any number it ends. A French contact `06 12 34 56 78` (key `612345678`) matches `+1 361 234 5678`, and an old seven-digit contact matches that number in every area code, so `nameOf` puts the wrong name on messages and `with: "<name>"` pulls in a stranger's conversation. From `09083584b`.
- Fix: allow a tail match only where the longer number's extra digits can be a country code and the shorter was written without one; otherwise exact match first, tail match only as the sole candidate.

### G. One contact that fails to parse breaks every Messages history read

- Status: open
- Severity: S3
- Where: [messages-people.ts:89](/packages/workspace/src/lib/mac-apps/messages-people.ts#L89)
- What: `readPeople` already treats Contacts as optional, with an `unavailable` result, but `JSON.parse` and `z.array(ContactSchema).parse` on the helper's list throw, so a contact the schema does not fit fails `list_conversations`, `search_messages` and `read_conversation` outright. From `e0bae5648`.
- Fix: `safeParse` and a caught `JSON.parse`, falling back to `unavailable("unreadable")`.

### H. A Files search over a network share that stops answering can tie up all of main's file threads

- Status: open
- Severity: S3
- Where: [folder-walk.ts:47](/apps/studio/src/electron-main/lib/folder-walk.ts#L47), [folder-search.ts:90](/apps/studio/src/electron-main/lib/folder-search.ts#L90)
- What: the walk's comment keeps reads under the thread pool's four so a dead mount cannot hold them all, but three folders read at once each stat eight entries at once, the root and each allowed folder walk in parallel, and a stalled walk is dropped and walked again on the next keystroke while its stuck reads keep their threads. A few keystrokes over a dropped SMB share park all four, and every async `fs`, `dns.lookup` and crypto call in main waits for the mount to time out; the main thread itself runs, so the stall monitor sees nothing. From `59ac819f0` and `5a5576bad`.
- Fix: one limit of three shared across every walk and stat, and no new walk of a root while an earlier one on it is still in flight.

### I. A page wait from the second chat in a group shows no banner

- Status: open
- Severity: S3
- Where: [group-item.tsx:155](/apps/studio/src/client/components/window/group-item.tsx#L155), [page-agent-overlay.tsx](/apps/studio/src/client/components/window/page-agent-overlay.tsx), [pane-tabs.tsx](/apps/studio/src/client/components/window/pane-tabs.tsx)
- What: the banner, the glow and the tab's asking mark all read the asks of one guessed chat, the page's opener or else the chat up in the group, but `window wait` lets any chat in the group wait on any of its pages. With chats A and B in a group and a page A opened, B's wait has no banner, no Skip or Done and no mark on the tab; only B's card says what to do. From `e3ee0f0f2`.
- Fix: find the open wait by page across the group's chats, and answer it with the chat that owns it.

### J. On a Mac, a folder's Open With menu says "No apps available"

- Status: open
- Severity: S3
- Where: [open-in-app.tsx:50](/apps/studio/src/client/components/open-in-app.tsx#L50), [open-with-menu.tsx:207](/apps/studio/src/client/components/open-with-menu.tsx#L207)
- What: `95a09fb20` always opens the Open With list on macOS, and the list leaves out the file manager, which has its own row below. For a folder only Finder opens, the menu reads "No apps available" directly above "Show in Finder"; before, the button opened Finder.
- Fix: leave out the empty line when the file manager's row is shown.

### K. "Page not responding" can come up over a page's own print dialog

- Status: open
- Severity: S3
- Where: [page-hangs.ts](/apps/studio/src/electron-main/browser-view/page-hangs.ts), [manager.ts](/apps/studio/src/electron-main/browser-view/manager.ts)
- What: the hang watch pings with `Runtime.evaluate` and leaves out dialogs, DevTools, sleep and hidden tabs, but not `window.print()`, which blocks the renderer until the print dialog closes. A page's own Print button starts a watch with its click; after about sixteen seconds in the dialog the card appears, and Reload kills the page. Not run: a page with `<button onclick="print()">` held in its dialog for twenty seconds settles it. From `6e5f6687c`.
- Fix: leave a printing guest out of what counts.

### L. Photos' own file names are used unchecked for the copies the helper writes

- Status: open
- Severity: S4
- Where: [Photos.swift:167](/apps/studio/native/mac-helper/Sources/Photos.swift#L167), [PhotosPicker.swift](/apps/studio/native/mac-helper/Sources/PhotosPicker.swift)
- What: `originalFilename` and `suggestedName` go straight into `appendingPathComponent`; a name with `/` or `..` would land outside the checked folder, written outside every sandbox. No such name was shown to occur.
- Fix: take the last path component, refuse `.`, `..` and empty names.

### M. A tab group name over 80 characters clears the name

- Status: open
- Severity: S4
- Where: [group-name-chip.tsx](/apps/studio/src/client/components/window/group-name-chip.tsx)
- What: `plainGroupName` returns nothing past `GROUP_NAME_MAX`, which saves as no name; the field has no `maxLength`. The sidebar's rename had it first; `1af898224` copied it into the chip.
- Fix: `maxLength={GROUP_NAME_MAX}` on both fields.

### N. A group copied from another computer can come out with its sides swapped

- Status: open
- Severity: S4
- Where: [tab-groups-file.ts:102](/apps/studio/src/electron-main/windows/tab-groups-file.ts#L102)
- What: a side with nothing worth opening elsewhere (only a New Tab) is dropped, so the right side is written first and opens as the left. From `1fab08fdd`.

### O. Smaller notes

- Status: open
- Severity: S4
- What:
  - `instrument app test apple-messages` reports Automation's status ([test-app.ts:195](/packages/workspace/src/lib/apps/test-app.ts#L195)), which history reads do not need (`be3cc8ded`).
  - A `steering-message` stream part would go whole to `captureException` ([llm-request.ts:826](/packages/workspace/src/logic/llm-request.ts#L826)); nothing asks for steering yet.
  - Comments the range made wrong: [help-page.tsx:531](/apps/studio/src/client/components/help/help-page.tsx#L531) (critical notices are dismissable since `188335a37`), and [report-dialog.ts](/apps/studio/src/client/atoms/report-dialog.ts) and [problem-reports.ts](/apps/studio/src/client/lib/problem-reports.ts) (Help's feedback attaches a chat since `368539bb8`).

## Checked and found correct

- `tab-groups.json` carries each tab's full address into the device's synced folder: deliberate tab sync, written only by its own device, out of the agent's reach under `.instrument/`. A sign-in link or `#access_token` left in a tab syncs with it.
- Messages history is read outside the sandbox only once Messages is connected, read-only.
- The Web Store patch's exact-origin check still lets real installs through.
- `sweepTabGroups` keeps every group when any kept file cannot be read.
- Error reports moved to `log()` redaction, a superset of `text()`; the stack sampler strips folders from frames.
- Office's `soffice` and `tar` are taken only as root-owned system programs.
- Project, memory and workspace identity records keep fields a newer build wrote.
- The `pick` ask kind and the new ask fields follow the older-build rules.
- `PageWaitBanner` answers only on the ask's own computer; a pick card's answer is an ordinary message.
- "Allow whole home folder" shows only on a file card, and the server refuses a `home` yes on anything else.
- The renderer diff adds no Node or Electron imports and no direct API calls.
- Hang detection pings rather than trusting Electron's `unresponsive`, which never fires with a debugger attached.

## Not covered

- `f0d6cf2fe..2298a3f8a` had only the safety and security pass; nothing in it was read for correctness or user-visible defects.
- Evals, `.agents/` scripts, the wireframe kit and the decision corpus were not read.
- Nothing was run on Windows or Linux.
