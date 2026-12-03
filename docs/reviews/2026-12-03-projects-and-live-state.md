# Projects and live state review

Reviewed: `a466e3b0db594e79020130d354b3e2f8b9c1a061..6b16a884ad13b2c1245b3296d4e4d56295722cb9` (87 commits across 305 files, +15,810/−4,421).

This second pass focused on project pages, selected project state in the new-chat composer, sidebar wells, delayed mixed-version sync, and the neighboring change to live usage-limit status. It includes the three commits that followed the first review's head. The range contains other changes outside these paths. Findings follow [REVIEW.md](/REVIEW.md) and cover distinct failure sequences from the first report.

## Findings

### A. A late project record can leave two live projects over the same migrated folder

- Status: deferred, watched in [the mixed-version follow-up](/docs/follow-ups/projects-mixed-version-duplicates.md)
- Where: [adopt-project-folders.ts:62](/packages/workspace/src/lib/chat/adopt-project-folders.ts#L62), [adopt-project-folders.ts:89](/packages/workspace/src/lib/chat/adopt-project-folders.ts#L89), [adopt-project-folders.ts:93](/packages/workspace/src/lib/chat/adopt-project-folders.ts#L93), [adopt-project-folders.ts:164](/packages/workspace/src/lib/chat/adopt-project-folders.ts#L164)
- What: Rename a project from Cooking to Kitchen in 2.x, so its marker still points to Cooking's original id. The first computer upgrades, adopts `Projects/Kitchen`, and removes the marker. If the marker removal reaches a second computer while the first computer's adoption record is delayed, 2.x on the second computer gives Kitchen a second id. If it upgrades before the adoption record arrives, it sees no named claimant and promotes the second id to a named project. Once the logs meet, both projects are live and both claim `Projects/Kitchen`. Chats and machine-local folder bindings can remain split between the two ids.
- Evidence: A probe staged the folder and marker change in a separate workspace, ran the legacy project reader and adoption there, and then copied the second device's real project log into the first workspace. Both distinct ids remained named Kitchen with the same home and both appeared in `listProjects()`. The five existing adoption tests also passed. The [mixed-version follow-up](/docs/follow-ups/projects-mixed-version-duplicates.md) anticipates duplicate results and describes a repair pass. This probe pins the ordering that produces one with readable files and two completed migrations.
- Fix: Preserve enough legacy identity evidence to reconcile an independently promoted duplicate after records arrive. Keep chat references through an alias and preserve each computer's folder bindings. Shared home alone cannot be the merge key because the [project model](/docs/architecture/synced-stores.md#L52) allows several intentional projects over a folder. This needs a mixed-version repair path and a regression test that delivers the marker removal before the corresponding record.

### B. An already-open project page still offers to start a chat in a deleted project

- Status: fixed
- Where: [use-delete-project.ts:24](/apps/studio/src/client/components/window/use-delete-project.ts#L24), [new-chat-view.tsx:260](/apps/studio/src/client/components/window/new-chat-view.tsx#L260), [new-chat-view.tsx:520](/apps/studio/src/client/components/window/new-chat-view.tsx#L520), [message.ts:187](/packages/workspace/src/rpc/routes/message.ts#L187), [projects.ts:208](/packages/workspace/src/lib/chat/projects.ts#L208), [new-message.ts:659](/packages/workspace/src/lib/new-message.ts#L659)
- What: Open Travel's project page, then delete Travel in another window. After the project list refreshes, the open page retains Travel's heading and the composer still shows “Project: Travel.” The page looks ready to start a project chat, but the workspace reads a retired project as unfiled when building the agent's project context. The composer also behaves this way when the delete action comes from the open page's own menu.
- Evidence: A Chromium probe opened Travel from its well and delivered the refreshed project list with Travel retired. The heading, button, and selected project id all remained. The message-context consequence was traced statically through `filedAs`. The probe did not send a model request.
- Fix: Resolve the active composer through the same live-project and alias rules as the project picker. Transition an open retired project page to the ordinary composer, preserving its draft and text. Exercise both the page's Delete action and a project-list update from another window, including Undo.

### C. The live chat list keeps showing “Limit reached” after the reset

- Status: fixed
- Where: [live-chat-list.ts:243](/packages/workspace/src/lib/chat/live-chat-list.ts#L243), [live-chat-list.ts:337](/packages/workspace/src/lib/chat/live-chat-list.ts#L337), [chats.ts:1293](/packages/workspace/src/lib/chat/chats.ts#L1293), [usage-limit-lifts.ts:54](/packages/workspace/src/lib/chat/usage-limit-lifts.ts#L54), [chat-row.tsx:716](/apps/studio/src/client/components/window/chat-row.tsx#L716)
- What: A fresh read clears a timed usage stop at its reset and an untimed usage stop after a week. The running list does not schedule a read for either deadline. A stopped chat can keep its old sidebar state while the app stays open, even if unrelated rows are read. A refresh of the stopped row or a successful reply on the same connection clears it.
- Evidence: A live-stream probe captured a limited row just before its timed reset, advanced the clock to the deadline, and observed no live patch in the following 250 ms. A fresh read returned idle immediately, and explicitly refreshing the stopped row emitted its idle patch. The event sources establish the same gap for untimed expiry. The probe exercised the real subscription with fixture chat records.
- Fix: Have the live list schedule the next usage deadline among its limited rows and enqueue just the rows due for reread. Recompute the deadline when a row changes and cancel the timer when reading stops. Test a reset while the list remains subscribed alongside the existing fresh-read tests.

## Verification and coverage

Three disposable reproductions passed and were removed. The adoption run also passed the five existing cases in its fixture. The Studio case used the full window's Chromium harness with a simulated RPC response. The sync case controlled delivery by copying device logs and folders. Actual cloud sync, packaged Studio, and real provider resets remain unverified. This pass sampled sidebar well and project filing behavior but did not exercise every drag-and-drop gesture or platform.
