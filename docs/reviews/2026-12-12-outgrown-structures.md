# Outgrown structures

Reviewed: snapshot at `3e7b073d5`

One lens over the whole tree: state that grew one field, flag or map per fix until its pieces stopped agreeing, where the shape itself makes the next bug likely or already causes one. Six readers took an area each (the renderer's in-app browser, Studio main's window and app lifecycle, the workspace's turn and chat runtime, the renderer's most-patched components, the stored data parts and their readers, tabs and tab groups), working from the heuristics in `REVIEW.md` § Outgrown structure, which this review drew from the repo's own earlier consolidations. A through J were each read again at the cited lines before they went in here; K onward are as the readers traced them. Duplicated constants and lists are the 2026-11-11 single-source review's ground and were left alone.

## Findings

### A. Three of four turn change trackers skip the turn check the fourth explains

- Status: fixed
- Where: [setup-changes.ts:374](/packages/workspace/src/lib/setup-changes.ts#L374), [chat-changes.ts:24](/packages/workspace/src/lib/chat-changes.ts#L24), [setting-changes.ts:23](/packages/workspace/src/lib/setting-changes.ts#L23), [bookmark-changes.ts:19](/packages/workspace/src/lib/bookmark-changes.ts#L19)
- What: setup changes compare the context's `turnId` because "a continuation started during an earlier turn still carries that turn's context"; the chat, setting and bookmark trackers look up by `turnKey` alone. A call left over from turn N (a promoted background job, a call still running after a force-stop) that renames the chat, sets a setting or changes a bookmark lands on turn N+1's card with N+1's Undo. After a force-stop skips `onFinish`, the orphaned map also lets a bookmark change through between turns, recorded where the next `onStart` throws it away.
- Note: the shape is five registries begun in `onStart` and consumed in `onFinish` (`agents/instrument.ts:149-296`); one turn record owned by `turn-context.ts` would keep the next tracker from skipping the check.

### B. A session save writes back every field it read, so a stale read reverts newer marks

- Status: fixed
- Where: [chat-records.ts:548](/packages/workspace/src/lib/records/chat-records.ts#L548), [chat-records.ts:1818](/packages/workspace/src/lib/records/chat-records.ts#L1818), [update-session-title.ts:36](/packages/workspace/src/lib/update-session-title.ts#L36)
- What: writers read the `Session.Type` row, spread one change and save it whole; `saveSession` reads the fold again and writes a setting for every field that differs. A star, archive, project or unread mark that lands between the writer's read and that fold read (the first-message titler is fire-and-forget) is written back to its old value, stamped newer, and wins on every device. The rollover boundary hit the same thing and was carved out in `1a6e484c9`.

### C. Files keeps its own "already asked" folders under the caller's listing

- Status: fixed
- Where: [file-system.tsx:885](/apps/studio/src/client/components/extend/file-system.tsx#L885), `window/use-folder-listings.ts`
- What: `requestedFoldersRef` drops a folder only when its load fails; the caller's listing drops one when it disappears. Open `a/` in Table or List view, delete it and bring it back, and its row shows empty, with no loading state, until the tab remounts.

### D. The Markdown export lists visible parts by hand beside `KINDS`

- Status: fixed
- Where: [chat-markdown.ts:59](/packages/workspace/src/lib/chat-markdown/chat-markdown.ts#L59), [message-data-part.ts:149](/packages/workspace/src/schemas/session/message-data-part.ts#L149)
- What: `VISIBLE` got settings and bookmark cards one commit each and never `data-chatChanges`, which the chat draws (`note-part.tsx:73`). `CHAT.md` drops the card for a renamed or moved chat while keeping its siblings. appEvent, pageTakeover, folderChanges, fromChat, branchedFrom and ratingCard are also `shown: "always"` and absent, with nothing saying whether on purpose. Same root as single-source F.

### E. `isQuitApproved()` is true before any quit exists

- Status: fixed
- Where: [quit.ts:29](/apps/studio/src/electron-main/lib/quit.ts#L29), [app-window.ts:1474](/apps/studio/src/electron-main/windows/app-window.ts#L1474)
- What: the quit actor starts in `createWorkspaceActor`, so before a workspace opens the answer is `?? true`, meaning "nothing to ask". The renderer-crash handler reads it as "the app is quitting" and skips recovery, so a crash at setup's folder step leaves a dead window.

### F. A window's close is three sets and two listeners, and one returns before clearing its flag

- Status: fixed
- Where: [app-window.ts:151](/apps/studio/src/electron-main/windows/app-window.ts#L151), [app-window.ts:1407](/apps/studio/src/electron-main/windows/app-window.ts#L1407)
- What: on Windows and Linux, close A (a chat at work, so it asks), close B while A's question is up, confirm in A: A is now last, the quit prompt takes the close, and the second listener returns before `agreedToClose.delete(window)`. Cancel the quit, open a window, close A: it closes at once without asking and its chats keep running. Also `adoptedBeforeUp` is never cleared on close, and "is this a spare" is answered three ways.

### G. An agent page's zoom is five structures that die with the guest

- Status: fixed `9eb7f442a` (partly)
- Where: [browser-pool.ts:340](/apps/studio/src/client/lib/browser-pool.ts#L340), [browser-pool.ts:1200](/apps/studio/src/client/lib/browser-pool.ts#L1200), [browser-pool.ts:1743](/apps/studio/src/client/lib/browser-pool.ts#L1743)
- What: "the person zoomed this page" is `shownOnce` having the target while `agentLayouts` does not. `disposeWebview` clears both, so after a discard, a move to another window or a crash remount, the first desktop-width slot zooms the agent's page out again over the person's own zoom.
- Note: `9eb7f442a` keeps both across a discard or crash remount in the same window. A move to another window still starts fresh there, since each window's renderer holds them; that half needs main to own the layout.

### H. A group's side panel floats by one window-wide flag

- Status: fixed
- Where: [side-panel-state.ts:57](/apps/studio/src/client/components/window/side-panel-state.ts#L57), `window/use-side-panel-room.ts:133`
- What: `shownWithoutRoomAtom` is one value for the window, reset only when the room changes. Float group A's panel in a narrow window, switch by keyboard to group B with the same side count and its panel shown (a new chat group starts that way), and B's panel floats unasked.

### I. A tab's "used by the person" moves from pending to noted before the write

- Status: fixed
- Where: [chat-tabs.ts:34](/packages/workspace/src/lib/chat/chat-tabs.ts#L34), [person-used-tabs.ts:18](/packages/workspace/src/lib/chat/person-used-tabs.ts#L18)
- What: `takePendingUse` runs inside `updateChatState`'s updater. If the write fails, `pending` is gone and `noted` blocks every later mark, so the person's use is never written while the page lives and the hidden-tab cap or archiving can close a tab they used.

### J. `lastStopper` is per chat and written by every session's end

- Status: fixed
- Where: [chats.ts:355](/packages/workspace/src/lib/chat/chats.ts#L355), [chats.ts:448](/packages/workspace/src/lib/chat/chats.ts#L448)
- What: a task's `session.done` sets it too. The chat writes a reply while t1 works, the person stops t1 alone, and the chat settles `by: "person"`: no unread mark and no notification for a reply nobody stopped.

### K. "The group on screen" has two sources

- Status: fixed (partly)
- Note: `goToPlace` with `newTab` (a place asked for in a tab of its own) still adds a second app tab; main keeps reading its kept pathname for `isGroupOnScreen`.
- Where: [window-tabs.ts:203](/apps/studio/src/client/components/window/window-tabs.ts#L203), [tab-groups.ts:418](/apps/studio/src/client/components/window/tab-groups.ts#L418)
- What: the router moves first and the app-tab model hears on `onResolved`; every group ask carries the model's `onScreen` while `groupUp()` reads the router. A link opened from group B's chat before B's route resolves lands in group A (plausible; the gap's length is unmeasured). The app-tab value still models a strip a window no longer has: seven unused methods, and `navigate` can add a hidden second tab that makes `close` close a tab instead of the window.

### L. "Is this page covered by a notice" is decided three ways

- Status: fixed (partly)
- Note: `pageCoverOf` is the one rule, called by the panel and by a tab's press, and counts a page dialog and a hung page. Its load-error fact still comes from two trackers: the panel's own `failure` (a 4xx/5xx with an empty document) and the pool's `coveredLoads` (any status >= 400), which only sends more presses down the render path.
- Where: `browser-panel.tsx` (`hasLoadError`), `pagesToSwap` with `isPageAsking`, `browser-pool.ts` (`coveredLoads`, `canShowInPlaceOf`)
- What: neither tab-press decider knows a page dialog or a hung page, so pressing the tab of a page with an `alert()` waiting shows it bare until `settlePress`, taking presses meant for the card (plausible; frame count unconfirmed).

### M. Open-in's seven caches have no invalidation

- Status: fixed
- Where: [file-open-target.ts:79](/apps/studio/src/electron-main/lib/file-open-target.ts#L79)
- What: after a file type's default app changes, the button names the old app for up to the disk store's 7 days; if Instrument became the default meanwhile, Open hands the file back to Instrument. The two icon caches refresh by different rules (plausible, path traced).

### N. Main's one-writer rule for tabs has side doors

- Status: fixed (partly)
- Note: the `set` channel keeps no window write of a `tab-groups.v3/` member, and every main write of a window's group list (drag carry, Merge All Windows, a carried group, a spare dressed for adoption) goes through `keepTabGroupList` with `changeTabGroupList`'s rules and change event. Left: drag carry still writes a window's app tabs whole through `tellWindowKeptState`; a new window's first list and app tabs are still seeded before it loads; the unanswered-asks overlay is still built twice (`mainKeptAtom`, `window-tabs.ts`), since folding them moves the tab groups' kept members, openers and `onScreen` into `mainKeptAtom`, a change of its own.
- Where: [kept-state.ts:1146](/apps/studio/src/electron-main/stores/workspace/kept-state.ts#L1146), `app-window.ts:1202`, `listCarriedGroup`, `tab-carry.ts`
- What: drag carry, Merge All Windows and spare adoption still write a window's tabs and group list whole through `tellWindowKeptState`, skipping `changeTabGroupList`'s rules and the change event, so another window's list of groups open elsewhere lags. The IPC `set` channel still keeps a window's own `window-tabs/<group>` write. The unanswered-asks overlay is built twice (`mainKeptAtom`, `window-tabs.ts`'s `askedAtom`) and neither lets go of an ask main never answers.

### O. The New Tab box shows one row's address while Return runs a row by index

- Status: fixed
- Where: `window/new-chat-view.tsx`
- What: if the live list re-ranks under the arrowed row, Return opens a different row than the box shows, or sends the shown address as a message (plausible).

### P. A tab's id is its current visit's id

- Status: fixed
- Where: [window.ts:84](/apps/studio/src/client/atoms/window.ts#L84), `tab-history.ts:20`, `tab-model.ts:1030`, `hosted-page.ts:676`, `agent-tab-asks.ts:444`
- What: the tab's lasting identity is carried in `agentId`, `stripKey` and `reopenedFrom`; six lookups apply different subsets, and each transition picks by hand which tab-life fields (`openedBy`, `shownToPerson`, `signIn`) survive. The agent replacing its own scratch page with a file (`use-openers.ts:1866`) drops `openedBy`, so the tab then counts as the person's. Fix chain `574b09259`, `aec8cd543`, `167c2aae2`.

### Q. One close or reopen changes three values with two owners, and the invariant is repaired after

- Status: open
- Where: `use-window-closes.ts`, `use-reopen-closed.ts`, `tab-groups.ts:1433`, main's `putOnClosedList` and `sweepTabGroups`
- What: closing a group sends three asks; `upkeptList` runs only in an open window's effect and main repairs closed windows separately. The structural cause of 2026-12-01-tab-service B, C and E, each fixed on its own. No open bug found.

### R. A chat's trash life cycle in the copier is folder presence in six places

- Status: open
- Where: [records-copy.ts:550](/packages/workspace/src/lib/local-records/records-copy.ts#L550), [records-copy.ts:1420](/packages/workspace/src/lib/local-records/records-copy.ts#L1420), `copier.ts:232`
- What: the stage (arriving, placed, trashing, taken out, putting back, removed elsewhere, expired) is never stored; each operation re-derives it from a different subset of folders, `.tmp` leftovers and the in-memory `#puttingBack`. Thirteen fixes to this cycle since 2026-11-01 (`d305e14dc` through `8b703b241`). No bug found by reading.

### S. Four changes-card kinds are switched by hand in seven readers

- Status: open
- Where: [message-data-part.ts:770](/packages/workspace/src/schemas/session/message-data-part.ts#L770), `card-undone.ts:24`, `message.ts:546`, `hand-off-model-text.ts:18`
- What: each reader has a case per card for undo, agent note and task hand-off; D is one that got skipped. `markCardUndone` acts on whatever part is at the address the client sends, defaulting to "project", with no kind check.

### T. `permissionAnswer`'s optional fields each belong to one kind, decoded three times

- Status: fixed
- Where: [message-data-part.ts:1641](/packages/workspace/src/schemas/session/message-data-part.ts#L1641), `permission-answer-model-text.ts`, `permission-asks.tsx:1401`, `chat-markdown.ts:320`
- What: an allowed admin command interrupted by quit (`run.is: "unknown"`) reads "Interrupted while running as administrator" in the app, "unknown whether it ran" to the agent, and "Couldn't run as administrator" in the export. A reader-side discriminated union over the same bytes must still accept every shape older builds wrote (`old-part-shapes.json`).

### U. A closed-list entry is four kinds in one bag of optionals

- Status: open
- Where: [tabs.ts:45](/apps/studio/src/shared/tabs.ts#L45), `closed-entry.ts`, `closed-tabs.ts:160`
- What: a window's tab, a group's lone tab, one side and a whole group share one schema (`groupTab`, `groupTabs` are `z.unknown()`), re-derived by about six readers. Risk only.

### V. Draft attachments are written whole from each writer's copy

- Status: fixed
- Where: `draft-staging.ts`
- What: each async writer guards with its own ref saying which draft the box is on; about eight such fixes since October, latest `16e738fc7`. A paste finishing after the box left its draft may be sent with it and show no chip (unconfirmed).

### W. `showOverSlot` takes nine positional parameters

- Status: open
- Where: `browser-pool.ts` (`showOverSlot`, `showInPlaceOf`)
- What: one added per fix, latest `takesPointer` in `f18b56e4c`; `showInPlaceOf` copies a claim back out by position with a bare `0` for the page layer. Risk only.

### X. The session machine keeps one queued message across three arrays

- Status: open
- Where: `machines/session.ts` (`queuedMessages`, `savedMessageIds`, `heldMessageIds`)
- What: each is pruned on different paths. Risk only.

## Not covered

`records-copy.ts` beyond the trash cycle, `drive-asks.ts`, `capabilities/window.ts`, `agent-browser.ts`'s flag tables, `markdown.tsx`, `prompt-editor.tsx`, `apps-home.tsx`, `electron-main/rpc/routes/apps.ts`, the ai-gateway package, and the debug routes.
