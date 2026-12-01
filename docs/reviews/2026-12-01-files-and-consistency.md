# Files, consistency and the tab service in main

Reviewed: `b4a8bc24c..81b0bf58b` (258 commits; 1,260 files changed, 39,475 insertions and 13,766 deletions).

Asked for after the 11-30 refactors landed: whether the Files changes and the consistency work (one list for every link menu, one table for where a plain click opens, delete with Undo instead of asking, copy and dialog conventions) landed whole, and what is still broken. Readers worked blind with `REVIEW.md`, one per area: the Files commits, the link menu and click placement commits, the delete-with-Undo and copy commits, and the tab service's move into main. Every finding below was re-read at the cited lines before it was written. C and E were confirmed by a probe (the journal copied out into a scratch file; the link resolver run under node); the rest are static traces, and nothing was run in the app. The history check found no declined finding or decision record that any of these reverses. One reader's finding, that Return presses Discard in "Discard changes?", was dropped: `docs/principles/dialogs-answer-to-keys.md` rules it, as macOS's own confirmations do.

Severity: S1 fix now, S2 fix soon, S3 worth doing, S4 note only.

## Findings

### A. ⌘D in a Files listing bookmarks the folder instead of duplicating the selection

- Status: fixed
- Severity: S2
- Where: [app-window.ts:266](/apps/studio/src/electron-main/menus/app-window.ts#L266), [app-window.ts:363](/apps/studio/src/electron-main/menus/app-window.ts#L363), [file-system-keys.ts:214](/apps/studio/src/client/components/extend/file-system-keys.ts#L214)
- What: `bindAppWindowChords` matches ⌘D (`bookmarkTab`, part of `WINDOW_CHORDS`) in `before-input-event` and prevents it before the renderer sees it; only a focused code editor is exempt. Files' menu shows "Duplicate ⌘D", but the key presses the Files tab's bookmark star. The collision dates from `764f939e9` over `e723ecda0`; `05dc1b16d` and `1e17e9303` kept it.
- Fix: make Bookmark This Tab menu-only, as `SAVE_PAGE_CHORDS` is, so web content gets ⌘D first.

### B. The app's and the agent's trashes land on Files' ⌘Z stack

- Status: fixed
- Severity: S2
- Where: [create-workspace-actor.ts:278](/apps/studio/src/electron-main/lib/create-workspace-actor.ts#L278), [files.ts:852](/apps/studio/src/electron-main/rpc/routes/files.ts#L852), [store.ts:101](/packages/workspace/src/lib/memory/store.ts#L101), [trash-chat.ts:239](/packages/workspace/src/lib/trash-chat.ts#L239)
- What: `trashItemUndoably` records into the process-wide `fileJournal`, whose newest entry Files' ⌘Z undoes. A memory the agent forgets, a deleted chat's folders and an empty draft all land there. ⌘Z in Files then puts back a memory file with no record instead of the person's rename, or, after a chat delete's toast is gone, the chat's work folder alone, which `reapWorkDir` never removes. From `587653b7d` and `e9042a605`.
- Fix: entries that only `byId` reaches (skipped by `latest()`), or a journal of their own.

### C. Deleting more than 100 memories leaves the rest in the Trash

- Status: fixed
- Severity: S2
- Where: [file-journal.ts:82](/apps/studio/src/electron-main/lib/file-journal.ts#L82), [trash-journaled.ts:61](/apps/studio/src/electron-main/lib/trash-journaled.ts#L61)
- What: the journal keeps the last 100 entries. Delete on 120 memories (⌘A, `7e78908d2`) records 120 and keeps 100; Undo puts back 100 and says "That was already put back.", and 20 stay in the Trash with their records deleted. The batch also pushes every earlier Files undo out. Confirmed by a probe of `createFileJournal`.
- Fix: one entry per batch, or keep entries a toast still holds.

### D. Delete Chat on a working chat acts without asking, and Undo returns only its files

- Status: fixed
- Severity: S2
- Where: [delete-chat.tsx:24](/apps/studio/src/client/components/window/delete-chat.tsx#L24), [trash-chat.ts:74](/packages/workspace/src/lib/trash-chat.ts#L74)
- What: since `e9042a605` one click cuts the turn and its tasks, kills background processes, closes the chat's tabs and deletes `node_modules` for good; Undo brings back the records and the work folder. The toast waits for the sessions to stop (up to about 8 s), and a second Delete in that gap runs a second `trashChat`, whose toast has no Undo and sits in front of the real one.
- Fix: send a working chat through the stop-before-closing question; refuse a trash for an id already in `chatsBeingTrashed`.

### E. Relative links in the Markdown editor resolve wrong on Windows and under folders named with # or ?

- Status: fixed
- Severity: S2
- Where: [open-target.ts:107](/apps/studio/src/client/lib/open-target.ts#L107)
- What: `hostPathOfHref` builds its base as `file://` plus `encodeURI` of the folder and reads `url.pathname`. On Windows, `C:\Users\sam\Docs\` gives `/C:/Users/sam/Docs/notes.md`, so every relative link is marked broken and ⌘-click opens nothing. On a Mac, `encodeURI` leaves `#` and `?`, so under `/Users/sam/C# notes/` the link `notes.md` resolves to `/Users/sam/notes.md`. From `e73cfcce6`; `f6c66dcb6` and `d4c7a1cf2` fixed the other readers. Confirmed by running the function under node.
- Fix: `hostPathOfFileUrl(new URL(href, fileUrlOf(folder) + "/").href)`, as `resolveImageSrc` does, and `hostPathOfFileUrl` for the `file:` branch.

### F. Quitting can hang on a "Leave site?" question no window shows

- Status: fixed `1a4e8bef2`
- Severity: S2
- Where: [manager.ts:2012](/apps/studio/src/electron-main/browser-view/manager.ts#L2012), [page-host.ts:122](/apps/studio/src/electron-main/windows/page-host.ts#L122)
- What: an agent-driven page with a `beforeunload` handler on the hidden page host (no window open, or a group a closed window lists) makes `askBeforeClosingPages("all")` post its question to that host, which draws no dialog; the leave question has no timeout and quit's approval never settles. Later ⌘Q presses join the same approval. From `987f311be`, widened by `4fc156ab0`.

### G. `window read` waits forever on a page that never answers

- Status: fixed `6363da3f6`
- Severity: S2
- Where: [agent-tab-reads.ts:110](/apps/studio/src/electron-main/windows/agent-tab-reads.ts#L110), [window-tab.ts:43](/packages/workspace/src/lib/chat/window-tab.ts#L43)
- What: reads answered in main run `executeJavaScript` with no time limit, and `answerTabAsk` is awaited with no timer. A page in a script loop or held on an `alert` hangs the agent's command; the window path gave up after 2 s. From `9de40a4a8` and `3f0e7c2fe`.

### H. An agent's close of a group a window lists leaves that window on an empty group

- Status: fixed `71feb7da5`
- Severity: S2
- Where: [agent-tab-closes.ts:48](/apps/studio/src/electron-main/stores/workspace/agent-tab-closes.ts#L48), [tab-groups.ts:1446](/apps/studio/src/client/components/window/tab-groups.ts#L1446)
- What: main drops the group, but the window's list keeps it and its upkeep runs only when the address or drafts change, so the window shows an empty row and stays on it. Before `ce109e9ed`, the window's own close dropped the group and moved off it. Seen in the app on 12-01 as an "(empty)" sidebar row.

### I. Copy, cut and drag still carry items inside a selected folder

- Status: fixed
- Severity: S3
- Where: [computer-page.tsx:800](/apps/studio/src/client/components/window/computer-page.tsx#L800), [computer-page.tsx:813](/apps/studio/src/client/components/window/computer-page.tsx#L813)
- What: `d6c317d5b` applied `outermostOf` to trash and duplicate only. With a folder disclosed and everything selected, ⌘C then ⌘V gives `docs copy/` and a loose `b.txt`; a move moves `docs` and then reports `b.txt` as changed.

### J. Double-clicking several files opens them over Files instead of across from it

- Status: fixed
- Severity: S3
- Where: [computer-page.tsx:2053](/apps/studio/src/client/components/window/computer-page.tsx#L2053)
- What: `3a6537246` sends one double-clicked file across, into the split; `openSeveral` still opens a selection's files in tabs on Files' own side. The `openFile` prop of `LinkSurface` it left without a caller can go with it.

### K. Open Link in the Markdown editor's menu replaces the editor's tab

- Status: fixed
- Severity: S3
- Where: [link-surface.tsx:131](/apps/studio/src/client/components/window/link-surface.tsx#L131)
- What: the editor's link menu runs the plain open from the file tab, which the click table places "here", so a website or file takes the editor's tab; a plain click on the same link's tooltip opens a new tab, as `ba6480331` intends.

### L. Five surfaces still read modifier keys by hand

- Status: fixed
- Severity: S3
- Where: [finder-places.tsx:308](/apps/studio/src/client/components/window/finder-places.tsx#L308), [computer-overview.tsx:68](/apps/studio/src/client/components/window/computer-overview.tsx#L68), [hold-marks.tsx:162](/apps/studio/src/client/components/window/hold-marks.tsx#L162), [context-chip.tsx:351](/apps/studio/src/client/components/window/context-chip.tsx#L351), [page-menu.tsx:39](/apps/studio/src/client/components/window/page-menu.tsx#L39)
- What: `79e11e79f` put links on `openClickGestures`, but Files' places open a new window on ⇧-click and in front on a middle click, Computer's tiles open in front on a middle click, hold marks and sent chips read ⇧ and ⌘⇧ their own way, and visited-page lists open ⇧-middle behind.

### M. A file link in a Markdown file or HTML page has fewer menu rows than in a reply

- Status: fixed
- Severity: S3
- Where: [link-surface.tsx:70](/apps/studio/src/client/components/window/link-surface.tsx#L70)
- What: `fileDestinations` builds its own surface with no Info, Preview, Show in Files or Share…, where a reply's file link uses `FILE_SURFACES.link` and `useFileRowRuns`. From `e777b475c`.

### N. History's Preview shows a folder as a file

- Status: fixed
- Severity: S3
- Where: [activity-page.tsx:961](/apps/studio/src/client/components/activity/activity-page.tsx#L961)
- What: `fileRowsOf` reads a trailing slash for a folder, and `pathOfAction` gives folder paths without one, so Preview and Space mount the file viewer on a folder. From `280e7f3f7`.

### O. Option-drag onto a side panel folder row moves instead of copying

- Status: fixed
- Severity: S3
- Where: [favorites-drops.ts:144](/apps/studio/src/client/components/window/favorites-drops.ts#L144)
- What: the Files listing copies on an Option-drag; a folder row in the side panel or Files' Favorites moves. From `6da33260a`.

### P. Memory Delete also deletes picks the search hides

- Status: fixed
- Severity: S3
- Where: [memory-section.tsx:710](/apps/studio/src/client/components/settings/memory-section.tsx#L710)
- What: picks are kept by the unfiltered names, so a pick hidden by a later search is deleted with the shown ones. History deletes only the rows shown.

### Q. File bookmarks, memories and skills say Copy Link and copy a file: address

- Status: fixed
- Severity: S4
- Where: [bookmark-menu.tsx:167](/apps/studio/src/client/components/window/bookmark-menu.tsx#L167)
- What: the shared list says Copy Path for a file and copies the path; the hand-built rows on these menus say Copy Link and copy `file:///…`.

### R. An agent closing a tab main does not keep is told the window does not answer

- Status: fixed `876362217`
- Severity: S3
- Where: [agent-tab-closes.ts:74](/apps/studio/src/electron-main/stores/workspace/agent-tab-closes.ts#L74)
- What: an unknown id or a tab in a `site:` or hosted group goes to the window, which refuses `close` since `3f0e7c2fe`, so the agent hears "the window does not answer that." instead of "no tab X is open.", and cannot close those tabs at all.

### S. Smaller notes

- Status: fixed
- Severity: S4
- What: `commandsAnswered` in `keyboard-place.ts` leaves out the dialog rule `commandTarget` follows, so Print…, Reload and Save Page As… stay enabled behind a dialog and do nothing (`f1a8c41ba`). `app-window.tsx:1770` still says "Error saving the page from {host}", missed by `c8e1f5b5d`.

## Not covered

Commits outside the four areas (app directory, scheduled chats, evals, release and tooling) were not read.
