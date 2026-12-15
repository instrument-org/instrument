# Recent work since the deep bug audit

Reviewed: `19646849e..89666385b` (526 commits, about 2,200 files)

A bug review of everything since the 2026-12-11 deep bug audit's snapshot, calibrated by `REVIEW.md`. Five readers took an area each, blind to this folder: Studio main, the workspace package (with the AI gateway and shared), the renderer's window and tab code, the rest of the renderer (settings, setup, connect cards), and the page editor, which this range deleted outright and so had nothing to report. Each finding below was checked against the code at the reviewed head; none was reproduced by running it. A to E are Important, F is a Nit.

## Findings

### A. A tab-id migration reruns on later launches and brings back stale closed tabs

- Status: fixed
- Where: [tab-ids-migration.ts:238](/apps/studio/src/electron-main/stores/workspace/tab-ids-migration.ts#L238), [kept-state.ts:732](/apps/studio/src/electron-main/stores/workspace/kept-state.ts#L732)
- What: `movedTabKeys` decides a file has moved when any of its new keys exists, and the old keys stay on disk for older builds. In `layout` the only moved key is `closes-waiting.v2`, which `settleAppTabsOnLoad` clears as soon as a window takes the waiting closes. So after an upgrade from a build that quit with closes waiting, every later launch rebuilds `closes-waiting.v2` from the stale `closes-waiting.v1`, and the first window adds those closes to its closed list again, including ones the person already reopened. The `groups` file has the same shape: once no `tab-groups.v4/*` key survives, the next launch rebuilds them all from `tab-groups.v3/*`. The fix is a key per file that marks the move done, checked in place of the data keys.

### B. A failed "Send when done" write strands the unwritten drafts until relaunch

- Status: fixed
- Where: [session.ts:782](/packages/workspace/src/machines/session.ts#L782), [session.ts:836](/packages/workspace/src/machines/session.ts#L836), [session.ts:689](/packages/workspace/src/machines/session.ts#L689)
- What: `SavingTogetherAndSpawningAgent` takes its messages out of `context.whenDone` on entry and keeps them only in `writingTogether`. When `saveSentTogether` throws partway (a draft folder or ask that no longer resolves, a failed record write), `onError` runs `leaveWritingTogether`, which drops `writingTogether`, and `Done`'s `letGoWhenDone` then releases only the now-empty `context.whenDone`. The drafts not yet written stay `sending`: gone from the box, absent from the chat, until the next launch settles them. The queued messages in the same batch also leave the queue unwritten. The fix is to put the sends not yet written back into `context.whenDone` (and the queue) before going to `Done`.

### C. Allow on a skipped or failed app row no longer says what it will install and run

- Status: fixed
- Where: [tool-connect-app-card.tsx:639](/apps/studio/src/client/components/message-part/tool-connect-app-card.tsx#L639), [tool-connect-app-card.tsx:541](/apps/studio/src/client/components/message-part/tool-connect-app-card.tsx#L541)
- What: `actionable` includes `declined` rows, so a skipped row keeps its Allow or Connect button, but `shownLine = line ?? commandLine ?? runsLine` shows the run line only when `line` is undefined, and `rowLine` answers "Skipped" or "X didn't connect." for those rows. `ConnectControls kind="run"` no longer gets `runs`, so nothing else says it. Pressing Allow on a skipped local server installs and runs a package, and pins its manifest as approved, without the card ever naming the command; a `cli` row's Connect hands chats its sign-in the same way. Before this range the folded card passed `runs={row.runs}`. The fix is to show the run or command line beside the status line whenever the action is on screen.

### D. Delete site data leaves the site's sessionStorage to come back at relaunch

- Status: fixed
- Where: [browsing-data.ts:69](/apps/studio/src/electron-main/rpc/routes/browsing-data.ts#L69), [tab-session-storage.ts:337](/apps/studio/src/electron-main/browser-view/tab-session-storage.ts#L337)
- What: Clear browsing data calls `forgetSessionStorage()` because kept sessionStorage "would bring it back", but the site card's `deleteSite` does not, and `deleteSiteData`'s storage list does not cover session storage. A site that keeps sign-in tokens there is restored signed in on the next launch after the person deleted its data. Both paths also leave the live pages' sessionStorage, which the periodic read captures again within seconds. The fix is a per-site forget on the manager, called from `deleteSite`, plus clearing or skipping the live pages' storage for the cleared origins.

### E. The Getting started group's draft name sticks after a close and reopen

- Status: fixed
- Where: [use-window-closes.ts:88](/apps/studio/src/client/components/window/use-window-closes.ts#L88), [use-reopen-closed.ts:144](/apps/studio/src/client/components/window/use-reopen-closed.ts#L144), [draft-names.ts:17](/apps/studio/src/client/components/window/draft-names.ts#L17)
- What: a closed group keeps `name` and `namedByLink` but not `namedForDraft`, and the reopen sets the name alone, which `withGroupOwn` takes as the group's own name. After closing and reopening a Getting started group with text in its draft, sending the draft no longer swaps the row's name for the chat's: `useDraftNameUpkeep` skips a group with no `namedForDraft`. The fix is to carry `namedForDraft` through the closed entry as `namedByLink` already is.

### F. An agent's reopen raises the wrong tab when the reopened tab gets a fresh id

- Status: open
- Where: [use-reopen-closed.ts:114](/apps/studio/src/client/components/window/use-reopen-closed.ts#L114), [tab-model.ts:2321](/apps/studio/src/client/components/window/tab-model.ts#L2321)
- What: `reopenTab` runs `withFreeIds`, which gives a tab whose id is already open its visit's id, but the agent path then calls `comesUpOverWorkedIn` and `windowTabs.raise` with the closed entry's `tab.id`, the tab that was already open. No sequence that puts one tab on the closed list twice was found, so this is a Nit until one is. The fix is to have the reopen return the id it placed the tab under.

## Not covered

The readers read by churn and did not get to `side-panel.tsx`, the zip extraction hooks, or the first-run tester scripts under `.agents/`. Two things were left unsettled: whether the Stripe CLI finds its config with the empty environment `path-program.ts` runs it in, and whether a background sessionStorage write that fails is retried, since `contentsFor` marks the text written before the write finishes.
