# The work merged into the workspace host branch, read together

Reviewed: `2cb67d57e2..a9de47f025` (`workspace-host`, 77 non-merge commits, 479 files changed, +18,857 / -8,729 lines)

Ten pieces of work, each reviewed on its own as it was built, were merged on one day. This read looked for bugs where two of them meet, or where one meets what the branch or `main` had before: models and accounts, files and folders, chats and schedules, processes, and the in-app browser. A second read took the two areas the first had read only in part, the records copier and the host's restarts (X to AC). Every finding was found by one reader and checked by another, most with a scratch test that failed.

## Findings

### A. A sign-out counts as followed while Claude Code or the saved keys could not be read

- Status: fixed `d62861c2bb`
- Severity: Nit
- Where: [move-default-model.ts:81](/packages/workspace/src/lib/model-access/move-default-model.ts#L81), [default-model.ts:407](/packages/workspace/src/lib/model-access/default-model.ts#L407)
- What: Signed out, with only a Claude account or a saved key left, on a launch where the first read of that connection failed: the move off Instrument Auto found nothing to move to, was marked done, and new chats stayed on a model the person could not use, at every later launch too.

### B. A damaged `agent-state.json` set aside at the start brings back the model from before the upgrade as one somebody chose

- Status: fixed `ced6dc6531`
- Severity: Nit
- Where: [damaged-records.ts:26](/packages/workspace/src/lib/workspace-host/damaged-records.ts#L26), [model-picks.ts:533](/packages/workspace/src/lib/settings/model-picks.ts#L533)
- What: With the file set aside, the default model was taken a second time from the old `preferences.json`, dated as a person's own pick, so nothing moved it again. The image and video models did the same.
- Note: `5ffbbb6434` keeps the stand-in model for someone who keeps no history, whose action log has no line to go by.

### C. The start's model fill is not tried again when a connection's list fails

- Status: fixed `d014189ed5`
- Severity: Nit
- Where: [move-default-model.ts:110](/packages/workspace/src/lib/model-access/move-default-model.ts#L110)
- What: No default stored, and the only connection offline at launch: the fill counted as done, and new chats had no model until the next launch even once the connection was back.

### D. An action log folder that can't be listed reads as a log with no line

- Status: fixed `b04d181588`
- Severity: Nit
- Where: [log.ts:100](/packages/workspace/src/lib/actions/log.ts#L100)
- What: On the first launch of this build, a moment's failure to list the folder made a model the app chose count for good as somebody's choice.

### E. A move still waiting for its disk is not updated when the Instrument folder is moved by hand and picked again

- Status: fixed `6fa758fdc0`
- Severity: Important
- Where: [workspaces.ts:511](/packages/workspace/src/lib/launch/workspaces.ts#L511)
- What: The Instrument folder went partway from disk A to B, then the person moved B to C in Finder and picked C. The waiting move still named B, so what was left on A never arrived.

### F. Chats are told there are no memories when a sync service empties the Instrument folder and leaves its subfolders

- Status: fixed `f25af0ee5e`
- Severity: Nit
- Where: [store.ts:225](/packages/workspace/src/lib/memory/store.ts#L225)
- What: `Memory/` listed fine and was empty, so the next message carried a memory note with nothing in it. The check for a folder that is away ran only when `Memory/` itself was missing.

### G. Four cloud files that never arrive stop every other cloud file from opening

- Status: fixed `eb486de112`
- Severity: Nit
- Where: [cloud-download.ts](/apps/studio/src/electron-main/lib/cloud-download.ts)
- What: Each stalled read kept one of the four turns for good, with no way to stop it, until the app was restarted.

### H. Bookmarks never follow a move again once `bookmark-moves.json` is damaged

- Status: fixed `e2a8d8d0db`
- Severity: Nit
- Where: [bookmark-moves.ts](/apps/studio/src/electron-main/bookmarks/bookmark-moves.ts), [damaged-records.ts](/packages/workspace/src/lib/workspace-host/damaged-records.ts)
- What: The file was not among those set aside at the start, and every later note refused to write over it.

### I. A project rename cut off before main hears of it leaves tabs and bookmarks on the old folder name

- Status: open
- Severity: Nit
- Where: [projects.ts:991](/packages/workspace/src/lib/chat/projects.ts#L991), [follow-move.ts:24](/apps/studio/src/electron-main/lib/follow-move.ts#L24)
- What: The app or the host ends between the folder's rename and main's handling of the news, which is stored nowhere, so no later launch replays it.
- Note: the window is a few milliseconds, and the project's own record, left on the old folder the same way, is the bigger half. [The finding](/docs/findings/a-project-rename-cut-short-leaves-the-old-folder-name.md) says why the whole rename is fixed at once or not at all.

### J. A turn that waited out a lost connection goes on beside the turn another computer started in its place

- Status: fixed `1537afc0d1`
- Severity: Important
- Where: [agent.ts:1111](/packages/workspace/src/machines/agent.ts#L1111), [wake-hold.ts](/packages/workspace/src/lib/chat/wake-hold.ts)
- What: Laptop A lost its connection partway through a turn, desktop B took the chat over after 12 minutes, and A went on as its connection returned, before B's stop had synced. Both worked in the same chat.
- Note: the hold is 10 seconds, so a sync slower than that can still overlap.

### K. A scheduled run that waited for the internet does its job hours late without knowing it

- Status: fixed `8fbc562116`
- Severity: Important
- Where: [scheduled-run-model-text.ts:56](/packages/workspace/src/model-text/notes/scheduled-run-model-text.ts#L56), [time-check.ts](/packages/workspace/src/lib/time-check.ts)
- What: A 6 PM run whose connection was down waited, the computer slept, and the job was done at 7 AM with a note that said it was on time: lateness was measured only up to when the note was written.
- Note: `41cf1b5f6e` covers a run that waited behind another computer, and `48d61143e0` says it again once the run is far later.

### L. One scheduled run waiting for another computer's turn stops every other schedule on this computer

- Status: fixed `7e41ecb46e`
- Severity: Nit
- Where: [scheduler.ts:390](/packages/workspace/src/lib/schedule/scheduler.ts#L390), [wake-queue.ts:387](/packages/workspace/src/lib/chat/wake-queue.ts#L387)
- What: Runs start one at a time, and the start waited for the other computer with no limit.
- Note: `d109349788` keeps the run owed until that turn is over; the first fix skipped it.

### M. Quitting with a draft that can't be saved asks nothing and loses the words

- Status: fixed `b9700b4b6d`
- Severity: Important
- Where: [quit-reasons.ts](/apps/studio/src/electron-main/lib/quit-reasons.ts), [create-workspace-actor.ts:507](/apps/studio/src/electron-main/lib/create-workspace-actor.ts#L507)
- What: The Instrument folder's disk was unplugged or full. The words were only in the app's memory, and the save at quit failed as the earlier ones had.
- Note: the drafts are kept in the machine folder and applied at the next launch, so the quit asks nothing. `f8d4e7454a` keeps the last words where a quit saves more than once. A draft thrown away while the folder is unreachable, then a quit, comes back.

### N. A folder marked Not allowed becomes readable by every chat once it is renamed in Files

- Status: fixed `7e9ba73ebf`
- Severity: Important
- Where: [follow-move.ts:24](/apps/studio/src/electron-main/lib/follow-move.ts#L24), [move-permission-paths.ts:17](/packages/workspace/src/lib/permissions/move-permission-paths.ts#L17)
- What: A rename or move in Files runs in main and told the host nothing, so the rule kept the old path and the renamed folder had none.
- Note: `0a9e97f520` saves the folder's own rule with no slash after it, and `8bf47dc269` writes the undo entry before the wait for the host. A folder renamed outside Instrument is still not followed.

### O. Updating straight from 2.0.9 or earlier puts open Files tabs back on the folders' old paths

- Status: fixed `0c2f679507`
- Severity: Nit
- Where: [kept-state.ts:296](/apps/studio/src/electron-main/stores/workspace/kept-state.ts#L296), [upgrade-workspace.ts:66](/apps/studio/src/electron-main/lib/upgrade-workspace.ts#L66)
- What: The upgrade rewrote the tabs' addresses on disk while a window's copy of them was already in memory, which was then written back over them.

### P. Moving or copying a file in Files quits the app on macOS

- Status: fixed `f349cf3984`
- Severity: Important
- Where: [entries-apart.ts](/apps/studio/electron-builder/entries-apart.ts)
- What: The two routes load a chunk that shared code with the host's entry, so main ran the host's own start, which ends its process. Unit tests never run the bundle. The production build fails when any entry can load another.

### Q. A popup's tab is lost for good by a quit, or by closing its window, when its opener is slower to close

- Status: fixed `a377c183f1`
- Severity: Important
- Where: [manager.ts:2019](/apps/studio/src/electron-main/browser-view/manager.ts#L2019)
- What: The popup's page finished first, and was taken for a page that closed itself.
- Note: `4259ef7c2e` closes the tab of an extension's page that did close itself.

### R. A popup that finishes after its opener's tab is gone does not close, and loads its address again

- Status: fixed `ba962deb87`
- Severity: Important
- Where: [browser.ts](/apps/studio/src/electron-main/rpc/routes/browser.ts)
- What: The news went only to the window that had the opener, which no window did.
- Note: `2ae8a2c51e` covers a popup whose page is in the out-of-sight window.

### S. A popup's tab disappears when its page crashes, and can't be reopened

- Status: fixed `23233800ba`
- Severity: Important
- Where: [manager.ts:1810](/apps/studio/src/electron-main/browser-view/manager.ts#L1810)
- What: An ordinary tab stays and loads again. Reload on a page that stopped responding ended the popup the same way.

### T. An extension's button shortcut does nothing while a popup's tab is up

- Status: fixed `ed30c714e3`
- Severity: Important
- Where: [extensions.ts:512](/apps/studio/src/electron-main/browser-view/extensions.ts#L512)
- What: The window was looked for through `hostWebContents`, which a popup's native view does not have, and the key was swallowed.

### U. A popup's tab moved to another window still counts as its old window's for extensions

- Status: fixed `cf5729e47b`
- Severity: Nit
- Where: [manager.ts:2486](/apps/studio/src/electron-main/browser-view/manager.ts#L2486)
- What: The move took only the view along, so `tabs.query` for the active tab answered another tab.
- Note: `00d74e2a7d` lets an extension close a popup no window shows.

### V. Past 20 hidden tabs, the tab cap can close or lose track of the popup just opened

- Status: open
- Severity: Nit
- Where: [tab-cap.ts:51](/packages/workspace/src/lib/chat/tab-cap.ts#L51), [popup-tabs.ts](/packages/workspace/src/lib/chat/popup-tabs.ts)
- What: A popup listed before its page has a clock sorts as the oldest, and one not yet listed is dropped from the agent's tabs.
- Note: unproven: found by reading, and neither reader could make it happen.

### W. A popup left hidden for hours is not put to sleep again after main refuses to unload it

- Status: fixed `1fbe20dfd4`
- Severity: Nit
- Where: [page-clocks.ts:283](/packages/workspace/src/lib/page-clocks.ts#L283)
- What: The page stayed marked as being unloaded, so nothing checked it again until a person showed and hid the tab.

### X. A computer whose chats stopped for good goes on telling the others it is awake and answering

- Status: fixed `b23bb0ebf2`
- Severity: Important
- Where: [device-status.ts:69](/apps/studio/src/electron-main/lib/device-status.ts#L69), [open-elsewhere.ts](/packages/workspace/src/lib/chat/open-elsewhere.ts)
- What: After the host's last end, main kept renewing a status that said a turn was under way, so the same chat on another computer waited with no limit.

### Y. A chat is not told its task was interrupted when a second end comes soon after the first

- Status: fixed `82313aa184`
- Severity: Nit
- Where: [chat-records.ts](/packages/workspace/src/lib/records/chat-records.ts), [wake.ts:432](/packages/workspace/src/lib/chat/wake.ts#L432)
- What: The next start wrote the turn's end before the note, and ended too. The start after it found nothing open and took the note as left.
- Note: `628e6fa1fe` covers a killed quit. A chat may be told twice in a tiny window.

### Z. Opening a chat after a crash just as another computer's delete of it arrives reports an error

- Status: fixed `37ac1cf1fc`
- Severity: Nit
- Where: [open-log.ts:116](/packages/workspace/src/lib/records/open-log.ts#L116)
- What: The copier moved the chat's folder away between the making of it and the listing. No message was lost.

### AA. A followed stream that fails in a run still up is opened again in a tight loop

- Status: fixed `15c8cc9691`
- Severity: Important
- Where: [follow-host.ts:83](/apps/studio/src/electron-main/lib/follow-host.ts#L83)
- What: The wait applied when the client was the same as last time, and oRPC wraps it anew each time it is awaited, so it never was: over 12,000 tries in half a second.
- Note: `70c671c27b` follows the next run at once when a run ends during the wait.

### AB. The workspace never opens when an update approved during the launch's upgrades fails to install

- Status: fixed `4b560b9139`
- Severity: Important
- Where: [create-workspace-actor.ts:219](/apps/studio/src/electron-main/lib/create-workspace-actor.ts#L219)
- What: A quit under way made the start wait on a promise that never settles, and the failed install took the quit back.

### AC. Bundled skills are not prepared again when the host ends while copying them

- Status: fixed `23c97cd82a`
- Severity: Nit
- Where: [create-workspace-actor.ts:607](/apps/studio/src/electron-main/lib/create-workspace-actor.ts#L607)
- What: Main asked once in a launch, so after an update the skills stayed the last build's until the next launch.

## Taking the global config out of the workspace package

Reviewed: `2a154bc2e8..87c5adf597` (42 commits, 565 files changed)

A reader checked each area after it was converted, and one more read the whole at the end. They found no change in what the app does and no bug in the product. What they found, and what was fixed, was in how the work is guarded: values a caller could leave out with no type or test noticing, tests that passed on nothing, and arguments handed on that nothing read. Two things are left on purpose:

- An Undo pressed on a memory card while the host is still starting fails with `WorkspaceNotStartedError`, where it could work a moment earlier before. Every other route that reads the services refuses then too.
- Most members of a services area are optional, so an empty area handed over by mistake still compiles. The hand-overs with no test of their own are the flags read in `agents/instrument.ts` and `task/fork.ts`, the hosted features in `web-search.ts`, the tab host in the chat trash route, and the scheduler's memory check.

## Not covered

- A second computer, a real loss of connection or sleep, an unplugged disk and an evicted iCloud file: these were stood in for by tests.
- Windows and Linux beyond what CI runs, a packaged build, and a phone.
