# Scheduled chats

A scheduled chat is an ordinary chat with a `schedule` setting. Each run is a turn in that chat, started the way any wake starts one, so the chat is the run history and a follow-up is a reply. The design and what is still to build are in [the plan](../plans/scheduled-chats.md). The whole feature sits behind the Scheduled Chats feature flag (`scheduled_chats` in `apps/studio/src/shared/features.ts`): with it off, the command is unavailable, the scheduler starts nothing, and none of the UI below shows.

## The setting

`schedule` is a chat setting ([chat-records.md](chat-records.md#the-files)), `{ name, paused, rule, runsOn }` ([`schemas/schedule.ts`](../../packages/workspace/src/schemas/schedule.ts)):

- `rule` is a JSCalendar recurrence (RFC 8984): `start` and `timeZone`, `recurrenceRules`, `recurrenceOverrides`, `excludedRecurrenceRules`. Skip writes `{ excluded: true }` into `recurrenceOverrides` at that run's local time.
- `runsOn` is the device that set it. Only that computer runs the chat; another shows the schedule and says it runs elsewhere.
- The setting's own `at` is when it was set, which the scheduler reads as the earliest time a run can be owed for, so resuming or changing a schedule never catches up times from before.

Run times come from our own expander over Temporal ([`schedule/run-times.ts`](../../packages/workspace/src/lib/schedule/run-times.ts)): `nextRunTimes`, `runTimes` and `lastRunTimeBetween`, all in the rule's zone, so a run at 8:00 AM stays at 8:00 AM across a daylight saving change. [`check-schedule.ts`](../../packages/workspace/src/lib/schedule/check-schedule.ts) refuses a rule that has no run left, runs more often than every 5 minutes (`MIN_RUN_GAP_MS`), or runs more often than hourly with no end (`OFTEN_RUN_GAP_MS`).

The agent sets it with `instrument chats schedule` ([`capabilities/chats-schedule.ts`](../../packages/workspace/src/lib/capabilities/chats-schedule.ts)), a chat-only command. The person changes it from the UI through the `changeSchedule` route, which takes pause, resume, stop, skip, or restore (Undo) and records a chat change as the command does ([`schedule/change-schedule.ts`](../../packages/workspace/src/lib/schedule/change-schedule.ts)).

## The scheduler

The scheduler is in main ([`electron-main/schedules/scheduler.ts`](../../apps/studio/src/electron-main/schedules/scheduler.ts)), a pure function of its dependencies, wired up in [`start-schedules.ts`](../../apps/studio/src/electron-main/schedules/start-schedules.ts). It owns timing and nothing else.

- **When it looks.** At start, whenever a chat's settings change or a chat is removed (the live `recordChanges` feed), on `powerMonitor` resume, and on a timer re-armed for the next run time but never more than 60 s ahead (`MAX_TIMER_MS`), since a timer set across a sleep fires late or early. Each look compares wall-clock time with monotonic time and logs a jump.
- **What is owed.** For each schedule this device runs, the latest run time between the newest of seven days ago (`CATCH_UP_MS`), the setting's `at`, and the last run's `due` (read from the chat's `data-scheduledRun` parts, `lastScheduledRunDue`). Earlier missed times in that window are skipped, and the next run's part names them. Anything older than seven days is dropped. A paused schedule is owed nothing.
- **Busy chats.** A time that comes while the chat is working, or while its last run is still under way or queued, is skipped, never queued behind it.
- **The start queue.** Owed runs wait in one FIFO queue. A start waits while memory is low, waits until the run before it is under way, keeps 60 s between starts (`START_GAP_MS`), and never happens in a dark wake (`readDarkWake`). Run Now skips the queue.
- **Starting.** A run is `enqueueWake` on the chat's own session with a text-less user message holding a `data-scheduledRun` part: `{ by, due, name, skipped?, timeZone }` (`by` is `schedule`, `person` for Run Now, or `nudge`). A power-save blocker (`prevent-app-suspension`) is held from the start until the run is done.
- **After a run.** When the chat settles, the scheduler asks for a verdict ([`schedule/run-verdict.ts`](../../packages/workspace/src/lib/schedule/run-verdict.ts)): `waiting` when the chat has an open ask, otherwise the chat's own model at low effort reads the run and answers `done`, `stalled`, `waiting` or `working`, its reason first. A stalled run is nudged with another wake (`by: nudge`) up to four times (`SCHEDULED_RUN_NUDGES`), then the person gets a notification that the run stopped before it finished. A turn working past 15 minutes (`HUNG_MS`) is stopped as the app.

A run is a wake like a task's report, so every guard on the chat's own turns holds. One more guard is for chats that talk to tasks unattended: a chat's 31st message to one task within five minutes is refused ([`chat/message-cap.ts`](../../packages/workspace/src/lib/chat/message-cap.ts)).

## A run's pages and the sidebar

- **A page with a window open.** A run's agent opens pages in its chat's tab group as any agent does. A chat in no open window's group is given a group of its own at its first page ([`agent-tab-asks.ts`](../../apps/studio/src/electron-main/windows/agent-tab-asks.ts) through `chatGroupGiven`, for a run under way as for a chat with no window open), which a window's sidebar lists then (`listChatGroupInNextWindow`).
- **A page with no window open** (macOS, where the app runs on with none) is mounted in the window out of sight ([`page-host.ts`](../../apps/studio/src/electron-main/windows/page-host.ts)): the app's renderer, never shown, whose pages are ordinary guests in their chat's group, taken by the first window that shows the group. Its pages sleep as any page out of sight does, and once every one there has slept 30 minutes (`RECLAIM_MS`) they are unloaded, each tab keeping its address to load again where a window shows it. The window is never made while the app quits.
- **The sidebar rule.** A run's group shows in the sidebar only when the run opened a page or ended waiting on the person; the latter lists its chat as a chat sent from the phone is (`listChatFromPhone`). Any other run leaves the chat out of the sidebar, unread.

## What the person sees

- **A run's line.** A run's turn opens on "Scheduled · Tue, Dec 8 8:00 AM", with when it was due when it ran more than 5 minutes late, or "Started by you" ([`scheduled-run-note.tsx`](../../apps/studio/src/client/components/scheduled-run-note.tsx)). A nudge shows no line.
- **The schedule line.** Once nothing runs and no card waits, the chat ends on the schedule's name and next run (and when it ends, for one that runs more than hourly), or Paused with Resume ([`schedule-line.tsx`](../../apps/studio/src/client/components/transcript/schedule-line.tsx)). Its menu has the next four run times, each with Skip, then Run Now, Pause or Resume, Change Schedule… and Stop Scheduling, which leaves a note with Undo until the person sends again.
- **Schedule….** Every chat menu and the command menu have Schedule… (Change Schedule… once it has one), which starts "Schedule this chat:" in the chat's box ([`schedule-in-box.ts`](../../apps/studio/src/client/components/window/schedule-in-box.ts)). There is no form.
- **The clock.** A scheduled chat shows a clock in place of its chat bubble in its tab, its sidebar row, the side panel and the command menu ([`chat-glyph.tsx`](../../apps/studio/src/client/components/window/chat-glyph.tsx)), and its head shows one before the title, dimmed while paused.
- **The side panel** lists scheduled chats above Chats, soonest first, with the next run in the date column, the schedule's name and next run in a tooltip, and Run Now, Pause and Stop Scheduling on a right-click; past four, "N more" or the heading lists the rest in place ([`side-panel.tsx`](../../apps/studio/src/client/components/window/side-panel.tsx)).
- **Notifications.** A run's reply notifies as any finished turn does, and with the app in front too ([`agent-completion-notifications.ts`](../../apps/studio/src/electron-main/lib/agent-completion-notifications.ts)).
