# Workspace host, second review before the beta

Reviewed: `87f5777e6..897b5a552`

Eight readers took one area each of the `workspace-host` branch, which moves the workspace into its own utility process. Each finding was then checked against the branch again before it was fixed; "read" below means the code says so and nobody saw it happen. Nobody ran the app, a packaged build, Windows or Linux for the review itself.

## Findings

### A. A person's own API key loses the thinking level and Fast

- Status: fixed `d01106f05`
- Where: [model-settings.ts](/apps/studio/src/electron-main/lib/model-settings.ts)
- What: the served model settings were applied in main only, so the host read an empty copy: no thinking level or Fast, and no served context windows or price steps.

### B. Open at login turns itself off

- Status: fixed `2d2f4c504`
- Where: [has-scheduled-chats.ts](/packages/workspace/src/lib/schedule/has-scheduled-chats.ts), [keeps-running.ts](/apps/studio/src/electron-main/tray/keeps-running.ts)
- What: a chat list read past its time limit went out partial and read as no scheduled chats, which removed the login item; a schedule coming back did not restore it.

### C. Joined full-page screenshots lose the display's color profile

- Status: fixed `a67c9c92e`
- Where: [join-pieces.ts](/packages/workspace/src/lib/pictures/join-pieces.ts)
- What: display-space pixels were written untagged, so a wide-gamut display's colors read as sRGB.
- Note: `5786f2093` converts the joined image to sRGB in the picture worker, so a model that ignores the profile reads the same colors.

### D. A crash during the launch's upgrades is not retried

- Status: fixed `80d04e919`
- Where: [upgrade-workspace.ts](/apps/studio/src/electron-main/lib/upgrade-workspace.ts)
- What: a step swallowed `LinkClosedError`, so the upgrades were never made again and chats still on their databases could open empty.
- Note: `fe73449c8` opens the workspace after a second run ends under the upgrades; `dc07b27f0` and `9ceec8ba4` keep the chats still on their databases out of the list then.

### E. A stop at the wrong moment leaks a hosted request slot

- Status: fixed `dfae514ef`
- Where: [hosted.ts](/packages/workspace/src/lib/workspace-host/main-contract/hosted.ts), [hosted-limiter.ts](/apps/studio/src/electron-main/lib/hosted-limiter.ts)
- What: a lease granted after the acquire aborted was never released until the host restarted.

### F. A quit just after launch says the folder is being updated

- Status: fixed `b6d056fca`
- Where: [create-workspace-actor.ts](/apps/studio/src/electron-main/lib/create-workspace-actor.ts), [quit.ts](/apps/studio/src/electron-main/lib/quit.ts)
- What: every launch was named an update for a quit, upgrades or not, and an unattended quit asked before the quit machine existed was lost.

### G. A scheduled run just starting when the host crashes is skipped

- Status: fixed `a469e064b`
- Where: [scheduler.ts](/packages/workspace/src/lib/schedule/scheduler.ts)
- What: the next host took the chat's latest recorded run as the cut-off one, nudged it again, and skipped the run that was starting.
- Note: a Run Now cut off before it began still matches an earlier Run Now, since it has no due time.

### H. No interrupted notice for a scheduled run with the app in front

- Status: fixed `611ff3ceb`
- Where: [start-schedules.ts](/apps/studio/src/electron-main/schedules/start-schedules.ts)
- What: the runs stream failed before the host's end was announced, which emptied the list of runs under way the notice reads.

### I. A background command that ended with the host still shows as running

- Status: fixed `b94291fca`
- Where: [use-task-background-processes.ts](/apps/studio/src/client/hooks/use-task-background-processes.ts)
- What: every new subscription starts at revision 0, so a window that had seen no change read the next run's stream as unchanged. The skills and projects hooks shared it.

### J. A chat scrolled up jumps back to its last turns after a restart

- Status: fixed `2f3c71589`
- Where: [use-transcript-feed.ts](/apps/studio/src/client/components/transcript/use-transcript-feed.ts)
- What: the feed's reset on the next run replaced the pages the window had read above.

### K. A message lands while the app says it failed

- Status: fixed `923ac01cc2`
- Where: [chat.tsx](/apps/studio/src/client/components/task/chat.tsx), [message-sends.ts](/apps/studio/src/client/lib/message-sends.ts)
- What: the host stores a message and then ends before it answers; the window says the send failed and gives the draft back.
- Note: `6bdf5fc46` fixes a new chat's first message, and a reply asks the next run whether its session has a message from the draft (`message.sentFromDraft`). Where that read fails too, the send still fails and the draft comes back beside the message. Never run in the app across a real host crash.

### L. Nothing says scheduled runs stopped when the host stops for good with no window open

- Status: fixed `2b889f23e`
- Where: [tray.ts](/apps/studio/src/electron-main/tray/tray.ts)
- What: the only signals were in windows.
- Note: the count of scheduled chats comes from the menu bar icon's chat list, so with Keep running off and every window closed nothing shows.

### M. Fast stays offered on a Claude account after Claude says it is off

- Status: fixed `45cdf1eab`
- Where: [claude-account/language-model.ts](/packages/ai-gateway/src/lib/providers/claude-account/language-model.ts)
- What: the host noted the reason in its own copy; the picker reads main's.
- Note: `noteReportedContextLength` had the same shape, so the picker showed the catalog's context length where Claude Code reported another; `f9876e0977` carries it to main too.

### N. A time zone change with the app open may not reach the agent

- Status: fixed `e5919223af`
- Where: [create-bash-env.ts](/packages/workspace/src/lib/create-bash-env.ts)
- What: Chromium follows a zone change in the browser process and renderers only, and Node rereads it only when `process.env.TZ` is assigned, so the host may keep the old zone until it restarts.
- Note: main's zone is in its state, read again on wake, window focus and once a minute; the host told another zone sets and deletes `TZ` (`followTimeZone`). Setting and deleting `TZ` was checked in Node on macOS and Windows; nobody has changed a computer's zone with the app open.

### O. Words typed during a long launch upgrade are lost on Quit Anyway

- Status: fixed `73b3e90338`
- Where: [serve-drafts.ts](/apps/studio/src/electron-main/drafts/serve-drafts.ts), [serve-bookmarks.ts](/apps/studio/src/electron-main/bookmarks/serve-bookmarks.ts)
- What: main's draft and bookmark ops wait on the start, which a quit approved mid-upgrade never settles, so the waiting batches go with the exit.
- Note: the drafts cannot open before the upgrades, which move them. The waiting batches are appended to a file per launch in the machine folder's `waiting-ops/` (`waiting-batches.ts`), which the next launch applies after its upgrades, passing over an op on a draft or bookmark changed since. A paste (`drafts:stage`) and a file taken out of a draft (`drafts:trash`) still wait in memory. Never run in the app across a real quit during an upgrade.

### P. An upgrade straight from 1.x leaves Files tabs and recent files on old paths

- Status: fixed `cc7e44225`
- Where: [app-stored-paths.ts](/apps/studio/src/electron-main/lib/app-stored-paths.ts)
- What: the stores were registered in main and the layout upgrade ran in the host, where none were.
- Note: a launch cut off between the host's moves and main's rewrite leaves the two stores on the old paths.

### Q. A report sent while chats are stopped can carry apps' account names

- Status: fixed `b1d13ef41`
- Where: [problem-reports.ts](/apps/studio/src/electron-main/lib/problem-reports.ts)
- What: with no run answering, the redactor got no account names to take out.

### R. A browser command fails when the page changes to a long or missing address

- Status: fixed `2133f3681`
- Where: [wire-error.ts](/packages/workspace/src/lib/workspace-host/wire-error.ts)
- What: crossing normalized the address the retry compares, so the retry failed too.

### S. On Windows a held host can outlive a crashed main

- Status: fixed `3f3d4c1a8`
- Where: [host-watchdog.ts](/packages/workspace/src/lib/workspace-host/host-watchdog.ts)
- What: Chromium ends a child whose channel closed only on macOS and Linux, and the host's own parent check runs on the thread that is held.
- Note: not yet watched on a real Windows host.

### T. A V8 fatal error in the host also records a crash of main

- Status: fixed `0d7d59ca6`
- Where: [workspace-host.ts](/apps/studio/src/electron-main/lib/workspace-host.ts)
- What: Electron emits `error` on the utility process, and with no listener the emit threw in main.

## Not covered

The running app, a packaged build, Windows and Linux.
