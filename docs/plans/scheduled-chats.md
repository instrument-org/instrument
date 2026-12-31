# Scheduled chats

Status: open. Phase one is built: the scheduler with catch-up and its start queue, the run check and nudges, the cap on a chat's messages to a task, the `schedule` command, the run's bubble, the bar over the reply box and its menu, a person's Stop kept as history, Schedule… in the chat and command menus, the clock on a scheduled chat's tab, rows and head, the side panel's Scheduled section, the Scheduled chats page, and a run's pages with no window open, in the window out of sight ([scheduled-chats.md](../architecture/scheduled-chats.md)). So is the menu bar or tray icon that keeps the app running with every window closed, with its Scheduled section, Open at login, the first notice that the app is still running and the count in its Quit's question ([windows.md](../architecture/windows.md#running-with-no-window)). So are starting no missed runs when the app opens, the message that offers them and the bar's offer in the chat; starting a long chat's run in a fresh window; asking about scheduled chats when their project is deleted, the default model changes or an account they use is signed out. Left before it ships: the clock in the phone's rows, and settling the sidebar rule now that a page an agent opens to read has no tab, so a run that only reads pages no longer lists its chat (see [the architecture](../architecture/scheduled-chats.md#a-runs-pages-and-the-sidebar)). Written 2026-11-30.

## Problem

A person can't ask Instrument to do something later or on a schedule: "every weekday at 8, check these three pricing pages and tell me what changed". The system prompt tells the agent nothing of its runs later than a command it left running, and the shell refuses `cron`, `launchctl`, `at` and their kin (`SCHEDULING_COMMANDS` in `packages/workspace/src/lib/create-bash-env.ts`), because a job scheduled that way would run outside the sandbox and the app.

Coding agents have started shipping this as "automations" (OpenCode, Claude Code Desktop, Codex), and each shows it in technical terms: cron strings, trigger builders, a separate automation object. Instrument's version has to read as an ordinary chat that happens to run on a schedule, set up in plain words.

## What a person sees

- **A scheduled chat is a chat.** The schedule is a setting on it, not a second object. Each run is a turn in that same chat, opened by a gray bubble on the person's side in place of a person's message, so the chat is the run history and a follow-up is a reply.
- **Setting one up.** The person asks in their own words, in any chat, and the agent writes the rule, however awkward ("every Panthers home game at 8 AM", "every 2 hours from 9 to 5 on weekdays", "the last Friday of each month"). Setting it is a step in the turn ("Scheduled this chat every weekday at 8:00 AM") that opens onto the rule and has Undo. A chat's menu and the command menu have Schedule…, which puts "Schedule this chat: " in the box; there is no form, and no cadence picker.
- **One mark.** A plain clock, in the color of the icons around it, takes the chat bubble's place wherever the chat shows, and stays there with one dot at its top right, amber while the chat asks and red once it has stopped: the sidebar, the side panel, the chat head (before the title), the command menu, the Scheduled list and the phone. The menu bar menu's Scheduled heading says it for its rows. Commands left running use a terminal window, so a clock always means a schedule.
- **A bar over the reply box has the controls.** It says when the chat runs next ("Tomorrow at 8:00 AM") over that date's name ("Panthers vs. Tampa Bay") or the schedule in words, with Run Now and Pause, and gives way to what matters more: a run under way with Stop, a run that was missed or cut off with Run Now or Continue, Paused with Resume. A permission or question card takes its place. The reply box under it is one line until it is used, since most of what a person does here is a button and not a message.
  - **Run Now** starts a run at once, its bubble reading "Started by you", and leaves the next run time as it was.
  - **Pause** keeps the run times and stops them coming: the chat's clock becomes a pause circle, and times that pass while paused are skipped, never caught up.
  - **Skip**, in the bar's menu, drops the next run alone, or the runs that were missed or cut off while the bar offers those.
  - **Change Schedule…** puts "Change the schedule: " in the box, since any change, from one game to a new rule, is a sentence to the agent.
  - **Stop Scheduling** takes the schedule off the chat and leaves "Schedule stopped" in it, with Undo until the person sends again.
- **Often.** A schedule that repeats more than once an hour has to have an end (a date or a number of runs), and the menu says it ("Every 5 minutes, until Dec 12"), as the bar does once the last run is next ("Last one tomorrow at 8:00 AM"). When the request names none, the agent asks with a question card. Nothing repeats more often than every 5 minutes. The `schedule` command refuses a rule that breaks either, so the agent learns the limit from the refusal.
- **Model and everything else** are the chat's own settings, changed where any chat changes them. Each run uses what is set when it starts, and the run's line names the model.
- **Where the list lives.** The side panel has a Scheduled section above Chats, one line per chat with the next run in its date column and a hover card for the rule, cut off after four. See all on its heading opens the Scheduled chats page, as does a row on top, "2 didn’t finish", while any run waits on the person. The page lists every scheduled chat, soonest first and paused last, with the runs that didn’t finish on top to run or skip; none starts by itself. Right-clicking a row offers Run Now, Pause and Stop Scheduling. The menu bar or tray menu has a Scheduled section, runs waiting on the person first, then soonest first, then paused, whose All Scheduled Chats… opens that page.
- **After a run.** The chat is marked unread by every run, so a schedule that rarely has news is not lost track of. A run with news, or one that ends waiting on the person (a question, a permission card, a sign-in), sends a notification, a question leading it; one with nothing new sends none unless notifications are set to Always. Asks wait in the chat as they do now. The chat's tab group, which a run gets before it starts, shows in the sidebar only when the run opened a page or ended waiting on the person; a run that only wrote a reply leaves the chat's row unread and its group hidden.
- **Missed and late runs.** Opening Instrument starts none of the runs missed while it was closed. One message says which chats missed one and offers to run them, and the chat itself shows that a run was missed. A run whose time passed while the computer was asleep with the app open runs once when it can (see Catch-up). A slot skipped because the last run was still going says so in the chat. None of this copy calls a run "due": it was missed, or it is late.

## How a run works

The scheduler lives in the main process and owns nothing but timing; a run is an ordinary turn started on the chat, as a reply from the phone is.

- **Next time.** The run times come from the stored rule (Schedule format below). The library that expands it is chosen when the work starts, by its age, stars, maintainers and release cadence, against a small expander of our own on `Temporal` for just the fields we store; `croner` can't express explicit dates, skipped times or "last Friday". The timer is re-armed at most every 60 seconds and compares wall-clock time against a monotonic clock, so a clock change or a sleep is noticed on the next tick (OpenClaw's `cron` does the same).
- **Catch-up.** On a full wake, a chat whose slot passed runs once, for the most recent missed slot, if it was missed within the last 7 days; older misses are recorded as skipped. Never a run per missed slot.
- **Not at launch.** A person who opens the app did not ask for a batch of chats to start, so a slot missed while it was closed waits for their answer to the message above. Closing the message means no, and the chat's bar says what it missed until it next runs or the person skips it. Claude Code Desktop catches up at launch as it does after a sleep; we don't.
- **Dark wakes.** A run never starts in a macOS maintenance dark wake: the computer is back asleep in seconds ([A sleeping Mac answers in dark wakes](../findings/a-sleeping-mac-answers-in-dark-wakes.md)). The device status file already knows when one is under way.
- **No pile-up.** A chat runs at most one scheduled turn at a time. A slot that comes while the last run is still working is skipped and noted, never queued. One that comes while the person is mid-turn in that chat runs once the turn is over, the latest only.
- **The app must be running.** The app runs schedules only while it is open. A menu bar or tray icon keeps it alive with every window closed, and it can start at login (`app.setLoginItemSettings`, read back with `wasOpenedAtLogin`; [windows.md](../architecture/windows.md#running-with-no-window)), which scheduled chats need on every platform: nobody should set a schedule and then close the last window without knowing the app quit. The first time closing the last window (or ⌘Q on macOS) leaves the app running with something scheduled, a notification says it is still running and how to quit; the icon's Quit asks first and says how many scheduled chats won't run.
- **Nothing wakes the computer.** Waking a Mac on a schedule needs root (`pmset`, `IOPMSchedulePowerEvent`), Windows Modern Standby stops desktop apps, and Linux freezes user space. A `powerSaveBlocker` holds the computer awake while a run, or any other chat, is working ([`awake-hold.ts`](../../apps/studio/src/electron-main/lib/awake-hold.ts)), and never for a run still to come.

## A page with no window

Many scheduled jobs need a web page, and today a run can't get one:

- An agent's page opens only in its chat's tab group, and a chat with none is refused with `NO_CHAT_TAB` (`apps/studio/src/shared/window/agent-opens.ts`). A scheduled chat nobody has open has no tab group.
- The page is a `<webview>` guest in an app window's renderer. With no app window, nothing answers the request for a tab (`askWindow`, `WINDOW_TAB_TIMEOUT_MS` in `packages/workspace/src/lib/chat/window-tab.ts`), and a guest dies with its window.

The fix has two parts:

1. **A run gives its chat a tab group before it starts**, without raising a window, the way a chat sent from the phone gets one (`listChatFromPhone` in `apps/studio/src/electron-main/windows/app-window.ts`; [drafts](../architecture/drafts.md)).
2. **A hidden window hosts the page when no app window is on screen.** A probe on Electron 45 showed a never-shown `BrowserWindow`, and one shown then hidden, hosting a `<webview>` that loaded a page and took CDP clicks, CDP screenshots and `capturePage`.

Kangentic (agent reference `kangentic`) ships the same thing for a task whose pane goes away while its agent still runs (`src/main/browser/browser-lane-handoff.ts`, `browser-lane-manager.ts`): an offscreen `BrowserWindow` on the task's own session at the page's URL, at 10 frames a second, rendering at the display's scale factor. What to take from it:

- **When not to hand a page over.** Not when the person closed it (closing is how they free its memory), not when the agent closed it, not when the page closed itself (loading a sent mail compose's URL again showed a live Send button), and never while the app quits (a window made during teardown kept the app from quitting). A sweep generation stops a window opened mid-teardown from outliving it.
- **One surface per page.** The hidden host is destroyed when a visible window shows the chat again, and an idle one is reclaimed after 30 minutes.
- **The host is a page like any guest**: no preload, no node integration, the browser session's user agent and permission policy, crash tracking.

Still to check in Studio itself: its own page pool and sleep rules ([in-app browser](../architecture/in-app-browser.md)) in a hidden window, and a locked screen.

## Unattended runs

A scheduled run has no one watching, so it gets guards an attended turn doesn't need.

- **One start at a time.** Scheduled starts go through one first-in, first-out queue: nothing starts while memory reads critical, or low for its first 10 minutes, one run at a time until its turn is under way, and at most one start every 60 seconds. Kangentic added this after three unattended starts at once all died overnight (`src/main/workflows/workflow-memory-gate.ts`). Studio already reads the system's own memory level (`apps/studio/src/electron-main/browser-view/memory-level.ts`). This also paces catch-up when several chats missed their slots.
- **What a run ended on.** `settleIsNews` (`packages/workspace/src/lib/chat/chats.ts`) knows only who stopped a turn, so a run that ends on a plain question reads the same as one that finished. After a scheduled run, one call to a small model sorts the last reply into done, still working, waiting on a person, or stalled, and a finished one into news or nothing new, which its notification goes by. Ask for the reason before the verdict: Kangentic measured a small model going from 3 misses in 22 to none in 66 once the reason came first (`src/main/automations/condition-check/condition-prompt.ts`). A chat's ordinary turns have a check of their own for the waiting case, made only when the person isn't looking at the chat (`packages/workspace/src/lib/chat/reply-check.ts`). (Kangentic's own workflow tasks mark themselves with a `Needs owner:` line instead; its model check is for board columns, `src/main/automations/turn-end/column-stop.ts`.)
- **Bounded recovery.** A stalled run gets at most 4 nudges, then one "stalled" notice, and a turn that has written nothing for too long is interrupted (Kangentic's `docs/architecture/workflows/workflow-engine.md`, recovery and hung turns).
- **A cap on chat and task messages.** A chat and its task can message each other with no limit today. A sliding window per receiving session, Kangentic's 30 sends per 5 minutes (`src/main/agent/mcp-http/session-send.ts`), stops two sessions trading messages all night without slowing real work, since each hop costs a whole turn. Studio's tasks can't start tasks, so its hop-depth limit isn't needed.

## Schedule format

The rule is the recurrence part of JSCalendar ([RFC 8984](https://www.rfc-editor.org/rfc/rfc8984)), the JSON form of the repeat rules calendar apps share, which covers one-off dates, lists of dates, skipped times, "the last Friday", several hours a day, and an end date or count:

- `start` and `timeZone` (an IANA name), so 8 AM stays 8 AM across daylight saving.
- `recurrenceRules`: `frequency` (`yearly` to `minutely`), `interval`, `byDay` with `nthOfPeriod` (negative counts from the end), `byMonthDay`, `byMonth`, `byHour`, `byMinute`, `bySetPosition`, and `count` or `until`.
- `excludedRecurrenceRules`, for times a rule leaves out.
- `recurrenceOverrides`, keyed by date-time: an entry no rule makes adds that time; `{ "excluded": true }` drops one, which is what Skip writes.

```json
{ "timeZone": "America/New_York", "start": "2026-12-13T10:00:00",
  "recurrenceOverrides": { "2026-12-17T08:00:00": {}, "2026-12-27T10:00:00": {} } }
{ "timeZone": "America/New_York", "start": "2026-12-07T09:00:00",
  "recurrenceRules": [{ "frequency": "daily", "byDay": [{ "day": "mo" }, { "day": "tu" }, { "day": "we" }, { "day": "th" }, { "day": "fr" }], "byHour": [9, 11, 13, 15, 17] }] }
{ "timeZone": "America/New_York", "start": "2026-12-25T17:00:00",
  "recurrenceRules": [{ "frequency": "monthly", "byDay": [{ "day": "fr", "nthOfPeriod": -1 }] }] }
{ "timeZone": "America/New_York", "start": "2026-12-12T14:45:00",
  "recurrenceRules": [{ "frequency": "minutely", "interval": 5, "until": "2026-12-12T18:00:00" }] }
```

A trigger with no known date ("when it rains", "when the playoffs are set") isn't a rule: the agent schedules runs that check and keeps its own explicit dates up to date.

## Storage

The schedule is a chat setting (`schedule`, folded newest-wins like the chat's title and model): the JSCalendar rule, the schedule's name, which the agent writes, `paused`, and `runsOn`, naming the one computer that runs it, as a phone's draft names the computer that sends it. Every device shows it; only the named one runs it, by default the computer it was set on. A run's line and a skipped slot are records in the chat like any other turn. Last run and next run are computed, not stored.

More than one computer is still new ground and needs its own review before one can take over by itself for another that has been gone. The person moves a schedule themselves.

## What the agent is told

- The system prompt's line that nothing of the agent's runs later than a command it left running changes to name scheduled chats, and the agent gets `instrument chats schedule` to set, change, pause, skip, run and remove any chat's schedule, which draws the step with Undo, and `instrument chats new --schedule` to make a chat for each job the person asks for ([decision](../decisions/2026-12-28-an-agent-starts-and-schedules-other-chats.md)). It takes the JSCalendar rule, the name and what each run does, and refuses a rule more often than hourly with no end, or more often than every 5 minutes.
- The shell keeps refusing `cron`, `launchctl` and the rest: a schedule goes through the app, never the computer's own scheduler.

## Not in phase one

- **Triggers other than time.** File watchers fire only while the app runs on that computer and fire on every save and sync; events from connected apps need apps that send events, and few do. Checking on a schedule ("every 30 minutes, look for new mail from…") covers most of it. If a plain-language condition ever joins time, it is checked by a small model with the reason asked for before the yes or no, as above.
- Keeping the computer awake, or waking it, for a run still to come.
- Running on a computer in the cloud.
- Computer use beyond the browser (agent-desktop is the chosen layer, separately).

## Prior art

- OpenCode's Automations: a scheduler in the server process re-reads its table at least every 30 seconds, skips missed slots so downtime runs once, and takes a leader lease; triggers are a time, an interval, cron, or an MCP event; no notification.
- Claude Code Desktop: one catch-up run for the most recent miss within 7 days, with a notification; keeping the computer awake can't beat a closed lid.
- Codex: no catch-up.
- OpenClaw `cron`: 60-second maximum timer, clock-jump detection, at most 5 missed jobs at startup then 5 seconds apart, deterministic jitter, skip while running.
- Kangentic: the page handoff, memory gate, turn-end check, recovery and send cap above.
