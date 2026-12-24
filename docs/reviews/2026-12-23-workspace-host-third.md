# Workspace host, third review before the beta

Reviewed: snapshot at `9b1a71615b`

Six readers took one dimension each of the `workspace-host` branch's changes against main, which move the workspace into its own utility process; the findings below came from the first day after an update, data, lifecycle, and the boundary between main and the host. A second reader then checked each finding against the code before it was fixed; "read" below means the code says so and nobody saw it happen. Nobody ran the app, a packaged build, Windows or Linux for the review itself.

## Findings

### A. A retried store upgrade can open the projects store on the workspace folder itself

- Status: fixed `929a53ab04`
- Where: [held-copies.ts:82](/packages/workspace/src/lib/local-records/held-copies.ts#L82), [upgrade-workspace.ts:425](/apps/studio/src/electron-main/lib/upgrade-workspace.ts#L425)
- What: the steps over the synced stores reached a run as soon as it linked. Made again after a run ended under them, they could reach the next run before its start installed the copier, and there `recordsCopyOf` answered undefined rather than throwing, since the host has no config before its start either. The projects store then opened on this device's file in the workspace folder, beside the copier that sends it, for the rest of that run.
- Note: the steps now go to the started run, as they did on main, where they ran once the workspace was up; the host throws for a store opened before its copier is installed. Two of the review's findings were this one, one from the first day and one from data.

### B. A phone-asked send whose host run ends after storing the message gives the draft back

- Status: fixed `7512886b57`
- Where: [send-asked-drafts.ts:127](/apps/studio/src/electron-main/drafts/send-asked-drafts.ts#L127)
- What: main released a draft another device asked this computer to send whenever the send failed, so a run that stored the message and ended before it answered left the words back in the draft beside the message. A new chat's draft had no chat to be settled against later, so sending it again made a second chat.
- Note: on a run's end under the send, main asks the next run whether the chat has a message from the draft (`internal.chats.draftMessagesIn`) and, where it does, leaves the draft on its way for that run's settling. A run that ends under `startChat` itself stores no message, so its draft is still given back, beside the empty chat it may have made.

### C. Main folds whole chats' records on its own thread after a host restart

- Status: fixed `3bedfb3cf6`
- Where: [settle-sent-drafts.ts:136](/apps/studio/src/electron-main/drafts/settle-sent-drafts.ts#L136)
- What: on every run after the first, main read and folded the records of each chat a draft points at, on its own thread, to finish the drafts the ended run had sent; a long chat holds main up for that time.
- Note: a later run now answers each chat's messages itself (`internal.chats.draftMessagesIn`). The launch's settling still folds in main, as it did on main before the branch: it runs whether or not a run of the host starts, and a draft on its way stays out of every list until it is settled, so asking the host there would tie the drafts to the host's start.

### D. A target's watch never settles in main once it is stopped

- Status: fixed `35d9b8fc71`
- Where: [manager.ts:2736](/apps/studio/src/electron-main/browser-view/manager.ts#L2736)
- What: main's `config.browser.whenTargetDestroyed` stopped watching on abort without settling, so the served call and its interceptors stayed pending, and every main stall line named it as in flight, after a host restart for the rest of the app's run.
- Note: the watch now rejects once stopped, which the host's side already reads as never settling, and the row is left out of the stall log beside `services.shell.exited`, since a live watch waits for as long as its tab lives.

## Not covered

The running app, a packaged build, Windows and Linux.
