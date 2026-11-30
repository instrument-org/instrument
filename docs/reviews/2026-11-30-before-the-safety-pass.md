# Correctness in the two weeks the safety pass read

Reviewed: `f0d6cf2fe..2298a3f8a` (about 1,900 commits; 1,722 files and 164,393 insertions outside tests, evals and docs), every finding checked against main at `b3fd0f564` or later.

`2026-11-27-safety-and-security.md` read this range for containment, privacy and what leaves the computer, and nothing else; this review reads it for everything else: defects a person hits, data loss, turns that fail or hang, and brittleness. Readers worked blind with `REVIEW.md`, one per area: window components (two halves), the rest of the renderer's components, the renderer's routes, lib and hooks, Studio main, the workspace's records and data layer, the workspace's agent side and tools, and the gateway, `shared` and tooling. Each finding had to still hold on current main, so line numbers are as of `b3fd0f564` (the renderer components reader's, `5798c6dd4`), and a defect fixed since was dropped: the side panel's Drives list that never refreshed went with the section in `45ef7a7e8`. Every finding below was re-read at the cited lines before it was written. Those marked "probe" were run by their reader as a throwaway test; the rest are static traces. The history check found no declined finding, `Rejected:` trailer or decision record that any of these reverses.

Severity: S1 fix now (containment, data, privacy or correctness live in shipping code), S2 fix soon (a real defect with a bounded trigger, or cheap hardening), S3 worth doing, S4 note only.

## Findings

### A. On Windows, `agent-browser screenshot` writes to a drive or share path without the folder rules

- Status: fixed
- Severity: S1
- Where: [agent-browser.ts:822](/packages/workspace/src/lib/shell-commands/agent-browser.ts#L822), [agent-browser.ts:649](/packages/workspace/src/lib/shell-commands/agent-browser.ts#L649)
- What: the wrapper decides whether a lone `screenshot` operand is a file with `isScreenshotPath`, which knows `./`, `/` and a lowercase image extension. agent-browser itself (`screenshot_positional_is_path` in its `cli/src/commands.rs`) also takes a drive path (`C:\...`) or a share path (`\\server\...`) as a file on Windows. So `agent-browser screenshot 'C:\Users\me\Documents\report'` passes the wrapper as a selector, skips `unsandboxedOperandRefusal`, and the CLI, outside the sandbox, writes the PNG there over whatever has that name. Probe: the wrapper passed `C:\Users\sam\Desktop\shot`, `...\Shot.PNG` and `\\server\share\shot` through unchanged, and refused `../../Desktop/shot`. The check is from `9360cfd88`; the hole opened when the 0.44 upgrade (`6630c9df8`) brought the CLI's Windows rule in.
- Fix: mirror the CLI's rule, drive and share hint included, on every platform, so the wrapper never reads as a selector what the CLI reads as a path.

### B. A stopped, failed or step-limited turn never records the originals it kept, so Undo misses it and a later Undo restores its damage

- Status: fixed
- Severity: S2
- Where: [instrument.ts:272](/packages/workspace/src/agents/instrument.ts#L272), [turn-originals.ts:125](/packages/workspace/src/lib/chat/turn-originals.ts#L125)
- What: `keepTurnFileVersions`, the only caller of `takeOriginals`, runs in `shouldContinue` when a turn ends normally. A Stop, an error and the step limit go to `Finishing` without it. The copy taken before the turn's first write stays in `Versions/`, but no `data-fileVersions` part names it, and the next turn's `beginTurnFileVersions` throws the list away. So the turn the person stopped because it was wrecking `~/Documents/plan.md` offers no Undo, the next turn that touches the file keeps the wrecked version as its "original", and `trimVersions` drops the real one first as the oldest. From `c25489e9e` and `88206ad4d`.
- Fix: record the kept originals at every turn end (`Finishing`), on the turn's last assistant message; keep the named-file versions on the normal path only.
- Note: `ea2fe134e` records a stopped, failed or step-limited turn's originals on its last reply, so the person's file is among its versions and a later turn no longer takes the stopped turn's output for the original. The stopped reply itself still offers no Undo button, since the reply-level Undo lists only files a reply named.

### C. A tab dragged out of a one-tab window into a slow window is lost

- Status: fixed
- Severity: S2
- Where: [tab-carry.ts:1204](/apps/studio/src/electron-main/windows/tab-carry.ts#L1204), [tab-carry.ts:518](/apps/studio/src/electron-main/windows/tab-carry.ts#L518), [kept-state.ts:536](/apps/studio/src/electron-main/stores/workspace/kept-state.ts#L536)
- What: `land` waits at most `BRINGS_UP_LIMIT_MS` (1 s) for the receiving window to draw the tab, then closes the source window regardless. Closing runs `forgetWindowKeptState`, whose `sweepTabGroups` deletes the group no window lists any more. A receiver busy for over a second (a heavy page, just after launch) has not yet applied the move, so its `moveTab` finds no group, the pages already handed over go with it, and the closed window is forgotten rather than kept as closed, so nothing reopens it. Pre-listing covers only `landing.kind === "new"` ([app-window.ts:1060](/apps/studio/src/electron-main/windows/app-window.ts#L1060)). From `9d2b9abaf` on the 1 s close of `76c920451`.
- Fix: close the source only once main has applied the receiver's change, or pre-list the group at the target for every landing kind.

### D. A turn ending on one computer releases or finishes drafts another computer is sending

- Status: fixed
- Severity: S2
- Where: [finish-answered-drafts.ts:32](/apps/studio/src/electron-main/drafts/finish-answered-drafts.ts#L32)
- What: `settleAfterTurn` acts on every `sent` draft for the chat whose turn ended and never looks at which device sent it; the launch rule in `send.ts` does. When computer Y sends into a chat and a turn there ends on X before Y's message has synced, X finds no message and releases the draft, so the sent words come back as an unsent draft everywhere and invite a second send. From `beac1049d`.
- Fix: skip drafts another device is sending, leaving them to their sender or the launch rule's day.

### E. An agent can empty a tab group another window is showing

- Status: fixed
- Severity: S2
- Where: [use-openers.ts](/apps/studio/src/client/components/window/use-openers.ts) (`close`, `moveTabs`, `groupTabs` find tabs in `windowTabs.allTabs`), [tab-groups.ts:649](/apps/studio/src/client/components/window/tab-groups.ts#L649), [app-window.tsx:1161](/apps/studio/src/client/components/window/app-window.tsx#L1161)
- What: closing a whole group open in another window is refused ("it closes from there"), but closing or moving that group's last tab is not. A chat in window A that runs `instrument window close <tab>` on window B's only tab of an unpinned group leaves B showing a group with no tabs, and a `moveTabs` also drops the group's own record (name, project); B does not notice until its address changes. Traced by the reader through two windows; only the lookup over every window's tabs was re-read here. From `d91e5e0bf` and `dc4b62ded`.
- Fix: refuse `close`, `moveTabs` and `groupTabs` on a tab whose group this window does not list, with the same "from its own window" answer.

### F. Opening or reloading one window deletes the other windows' hover pictures and page thumbnails

- Status: not a defect
- Severity: S2
- Where: [hover-pictures.ts:199](/apps/studio/src/electron-main/windows/hover-pictures.ts#L199), [page-thumbnails.ts:131](/apps/studio/src/electron-main/browser-view/page-thumbnails.ts#L131)
- What: `keepOnlyHoverPictures` and `keepOnlyPageThumbnails` delete every cached file not in the keys they are given, and each window's housekeeping passes only its own tabs. So a third window's first render blanks the pictures of every tab in the other two until they are captured again. Hover pictures from `4c1150ada`; thumbnails had it before the range (`f8ad353bf`).
- Fix: sweep once in main at launch against every kept tab; windows only report keys they forget.
- Note: each window's housekeeping passes the tabs of every group in the shared tab groups file (`joinTabGroups` over every member), so another window's grouped tabs are kept. The pages drawn inside another window (`page:` groups) are in that window's own file, so their thumbnails can go, and are captured again when shown.

### G. Landing a branch skips the type check and tests of the packages that depend on what it changed

- Status: fixed
- Severity: S2
- Where: [land.sh:178](/scripts/land.sh#L178)
- What: `check:types --filter="[$target]"` selects only the packages the branch changed; Turbo needs `...[ref]` for their dependents, and `vitest related` gets each package's own files only. A signature change in `packages/shared` that breaks a caller in Studio lands green and turns main red at CI. The comment above it states the intent the filter misses. From `7c600a87d`, carried over by `f12172df5`.
- Fix: `--filter="...[$target...HEAD]"` for types, and the changed `packages/*` files passed to dependent packages' `vitest related`.

### H. On Windows, a file on a network share gets an address with its server dropped

- Status: fixed
- Severity: S2
- Where: [file-url.ts:15](/apps/studio/src/client/lib/file-url.ts#L15)
- What: `fileUrlOf("\\\\server\\share\\doc.html")` filters out the second empty segment and gives `file:///server/share/doc.html`, and `hostPathOfFileUrl` reads that back as `/server/share/doc.html`; probe confirmed both. Bookmarks keep this address since the bookmarks work in this range, so a bookmarked share file or folder opens a path that is not there, as does a share file's page tab. `typed-path.ts`'s `pathOfFileUrl` already reads `url.host` right, so the two readers disagree. Related: a bookmark of `C:\` comes back as `C:`, the current folder on C.
- Fix: one helper for both directions that puts the server in the address's host; keep the separator on a drive's top.

### I. On Windows, a folder link in a document opens as a file

- Status: fixed
- Severity: S2
- Where: [link-surface.tsx:62](/apps/studio/src/client/components/window/link-surface.tsx#L62), [link-surface.tsx:80](/apps/studio/src/client/components/window/link-surface.tsx#L80), [files-screen.tsx:1030](/apps/studio/src/client/components/window/files-screen.tsx#L1030)
- What: each tells a folder by `hostPath.endsWith("/")`, but on Windows `hostPathOfFileUrl` turns every `/` into `\`, so `[notes](notes/)` in a Markdown file opens through the file view and bookmarks as a file. Probe confirmed the trailing `\`. Before the range (`e96f3874d`, `351bcd523`), in files the range edited.
- Fix: carry `isFolder` from the URL's own pathname.

### J. ⌘K's Close Other Tab Groups closes groups in other projects

- Status: fixed
- Severity: S2
- Where: [command-menu-commands.tsx:356](/apps/studio/src/client/components/window/command-menu-commands.tsx#L356)
- What: the sidebar's command of the same name closes the other rows it lists, which are the current project's (`groupsInProject`); ⌘K's closes every unpinned group in the window, across projects, though its comment says they match. In a group of project "Reading", it also closes the root group the person cannot see. Each is reopenable from the closed list. From `061ba28b3`.
- Fix: compute the others with `groupsInProject` and the sidebar's project, one helper for both.

### K. An older page that arrives after the transcript resets leaves a hole of turns that never fills

- Status: fixed
- Severity: S2
- Where: [use-transcript-feed.ts:100](/apps/studio/src/client/components/transcript/use-transcript-feed.ts#L100)
- What: the page is asked for `before` the first held message and applied to whatever the query holds when it arrives. If ⌘R or a stream retry reset the feed meanwhile, the late page goes on top of the last page, the turns between are gone, and `hasOlder` now comes from the late page, so later loads continue above the hole.
- Fix: apply the page only while the first held message is still `before`, and forget pending pages on a reset.

### L. A task's inherited chat history stops loading after one page

- Status: fixed
- Severity: S2
- Where: [transcript.tsx:198](/apps/studio/src/client/components/transcript/transcript.tsx#L198), [transcript.tsx:353](/apps/studio/src/client/components/transcript/transcript.tsx#L353)
- What: the loader asks again only when `held` changes, and `held` counts the task's own turns, which an inherited page never changes. So a task forked from a 50-turn chat loads one page of it, "Earlier in the chat" shows too few, and opening it starts mid-conversation. From `24fd3c3ad`.
- Fix: key the re-ask on the first held message id or the total turns held.

### M. The arrow keys' ring around a message, and its scroll, are wrong at any zoom but 100%

- Status: fixed
- Severity: S2
- Where: [message-keys.tsx:223](/apps/studio/src/client/components/transcript/message-keys.tsx#L223), [message-keys.tsx:255](/apps/studio/src/client/components/transcript/message-keys.tsx#L255)
- What: screen-pixel rect differences are used as layout lengths and scroll amounts; `chat-find.tsx` divides by the zoom, this does not. Probe at 150%: ring `top=348`, `h=204` against an expected `228` and `144`. From `1bd70b095`.
- Fix: divide by the zoom (`rect.height / el.offsetHeight`) first.

### N. An extension's `chrome.downloads.erase` rewrites the whole download list once per entry

- Status: fixed
- Severity: S2
- Where: [extension-download-calls.ts:278](/apps/studio/src/electron-main/browser-view/extension-download-calls.ts#L278)
- What: each `removeDownload` does a synchronous full write of the store, a publish and every watcher's re-read, so `erase({})` over the 1,000 kept downloads freezes main for seconds. From `eec291619`.
- Fix: a `removeDownloads(ids)` that writes once.

### O. Files: trashing a folder and something inside it stops partway

- Status: fixed
- Severity: S2
- Where: [file-system.tsx](/apps/studio/src/client/components/extend/file-system.tsx) (`picked()`, `case "trash"`), [computer-page.tsx](/apps/studio/src/client/components/window/computer-page.tsx) (`trashInTurn`)
- What: with a folder opened in place and select-all, ⌘⌫ trashes the folder, fails on its child, and never reaches what comes after; ⌘D copies the child twice. Before the range (`88377cdb2`).
- Fix: drop any selected path inside another selected folder, as the Finder does.

### P. Smaller defects, all worth fixing

- Status: open
- Severity: S3
- What, each traced by its reader and re-read here at the cited lines unless noted:
  - `office` and `soffice` hang for the rest of the run after two failed setups: the slot is taken before a `try` and released after an unguarded dispose, and a waiting call ignores Stop (probe; [run.ts:50](/packages/workspace/src/lib/office/run.ts#L50), `fddafd547`).
  - `office recalc` leaves the non-anchor cells of an array formula stale and uncounted (probe; [recalc.ts:170](/packages/workspace/src/lib/office/recalc.ts#L170)).
  - A synced store file replaced by a longer one is folded from the old offset, dropping its first records (probe; [synced-fold.ts:29](/packages/workspace/src/lib/synced-store/synced-fold.ts#L29), older than the range, which put projects and memory on it).
  - Launch finishes a draft whose message has synced while its turn is still running on another computer, so that computer's Stop has no draft to give back ([send.ts:106](/packages/workspace/src/lib/drafts/send.ts#L106)).
  - A group can end up open in two windows when the other window takes over two seconds to answer "show it there" ([tab-groups.ts:555](/apps/studio/src/client/components/window/tab-groups.ts#L555)).
  - A drag-out's pre-listing misses a tab whose strip key differs from its id after back or forward ([kept-state.ts:651](/apps/studio/src/electron-main/stores/workspace/kept-state.ts#L651)).
  - Every launch stats up to 1,000 finished downloads on main's thread, extensions or not ([extension-download-calls.ts:131](/apps/studio/src/electron-main/browser-view/extension-download-calls.ts#L131)).
  - A resumed Claude-account step deletes its transcript when the first call after resuming fails on the API's side ([language-model.ts:457](/packages/ai-gateway/src/lib/providers/claude-account/language-model.ts#L457)); whether such a result-only failure happens is unconfirmed.
  - Fast shows in the picker for families that send nothing for it ([model-choices.ts:152](/packages/ai-gateway/src/lib/model-choices.ts#L152)).
  - A complete reply ending in an unrecognized finish reason is retried as cut off, since usage is missing on the OpenAI-compatible path ([unfinished-reply.ts:86](/packages/workspace/src/lib/unfinished-reply.ts#L86)).
  - A typed path still opens after the command menu is dismissed ([command-menu.tsx:697](/apps/studio/src/client/components/window/command-menu.tsx#L697)).
  - A run-as-administrator card answered elsewhere keeps its buttons and shows no answer line ([permission-asks.tsx:296](/apps/studio/src/client/components/permission-asks.tsx#L296)).
  - The spreadsheet viewer reloads the workbook on every refetch, losing the sheet, and a failed refetch replaces a working view with the error ([xlsx-viewer.tsx:46](/apps/studio/src/client/components/document-viewers/xlsx-viewer.tsx#L46)).
  - Switching message versions on the last turn is taken as a send and the view jumps ([scroll-owner.ts:427](/apps/studio/src/client/components/ui/scroll-owner/scroll-owner.ts#L427)).
  - The Enter that confirms an input-method candidate saves a Files rename ([file-system.tsx:5161](/apps/studio/src/client/components/extend/file-system.tsx#L5161)).

### Q. Notes

- Status: open
- Severity: S4
- What:
  - `scripts/fix.ts:32` would skip a regenerating test outside `src/`; none is today.
  - `packages/shared/src/page-distill.ts` has no caller, and its table branch reads typed cell text.
  - On Windows, an agent-browser command whose signal already fired still runs to its own timeout.
  - `ResumeRecordSchema.claudeSessionId` takes any string into an `rm -rf` path; a UUID check costs one line.
  - Quoting picks an older drawn reply over a newer boxed one holding the same words.

## Checked and found correct

- `sweepTabGroups` skips the sweep when any kept file cannot be read; `readObject` sets a corrupt file aside rather than writing over it.
- The op mirror shared by drafts and bookmarks keeps pending batches over snapshots and drops a refused one.
- A retract's `edited` and a message's `earlierVersions` are optional fields older builds read as before; the new administrator ask values sit in ask records only.
- `restoreFileVersion` refuses a file that is now a link, and `file-versions` claims names with `O_EXCL`.
- `bash` moves a command that outlives its yield window to the background; `apps/request.ts` drops credentials and query-auth on a cross-origin redirect.
- `run-as-admin` hands the command over only as argv or `-EncodedCommand`; matching the cancel codes is unavoidable there.
- The hosted limiter's pacing, priority lane and release-once hold; `releaseWhenBodyEnds` covers end, error, cancel and abort.
- `land.sh` only fast-forwards and never forces; `commit.sh` rebuilds on a moved tip.
- Every close a person makes goes through the stop-before-closing question; an agent's own closes are exempt by design.
- Paste in Files moves only when the clipboard's paths match what was cut; Trash offers Undo only when every item has a journal entry.

## Not covered

- Evals, `.agents/` scripts, skills and fixtures were not read.
- Nothing was run on Windows or Linux; A, H and I are Windows-only and were settled by reading and unit probes.
- Findings marked as traced by their reader through two windows or two devices (C, D, E) were not reproduced.
