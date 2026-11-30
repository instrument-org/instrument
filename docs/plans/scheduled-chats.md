# Scheduled chats

Status: open. Designed and wireframed, not started. Phase one is the in-app scheduler, the agent's `schedule` command, the schedule card and chip, catch-up on wake, and a page for a run with no window on screen. It ships only with the menu bar or tray icon that keeps the app running with every window closed. Written 2026-11-30.

## Problem

A person can't ask Instrument to do something later or on a schedule: "every weekday at 8, check these three pricing pages and tell me what changed". The system prompt tells the agent nothing of its runs later than a command it left running, and the shell refuses `cron`, `launchctl`, `at` and their kin (`SCHEDULING_COMMANDS` in `packages/workspace/src/lib/create-bash-env.ts`), because a job scheduled that way would run outside the sandbox and the app.

Coding agents have started shipping this as "automations" (OpenCode, Claude Code Desktop, Codex), and each shows it in technical terms: cron strings, trigger builders, a separate automation object. Instrument's version has to read as an ordinary chat that happens to run on a schedule, set up in plain words.

## What a person sees

- **A scheduled chat is a chat.** The schedule is a setting on it, not a second object. Each run is a turn in that same chat, opened by a "Scheduled" line in place of a person's message, so the chat is the run history and a follow-up is a reply.
- **Setting one up.** The person asks in their own words, in any chat. The agent says the schedule back in a card ("Every weekday at 8:00 AM, next: tomorrow at 8:00 AM") with Change and Cancel. A chat's menu and the command menu also have Schedule…, which opens the same card. A cadence is one of: once, every day, weekdays, every week, every month, at a time; nothing shows cron or an interval builder.
- **One mark.** A plain clock, in the color of the icons around it, takes the chat's glyph wherever the chat shows: the sidebar, the side panel, the chat head, the command menu, the Scheduled list, the menu bar menu and the phone. The chat head adds a chip with the schedule in words; the chip opens the schedule's controls: what it repeats, the next run, Run Now, Pause, Stop Scheduling.
- **Model and everything else** are the chat's own settings, changed where any chat changes them. Each run uses what is set when it starts, and the run's line names the model.
- **Where the list lives.** The side panel has a Scheduled section above Chats, and its heading lists every scheduled chat in the panel, the way the Chats heading lists every chat; there is no Scheduled page. Right-clicking a row offers Run Now, Pause and Stop Scheduling. The menu bar or tray menu has a Scheduled section, soonest first, whose All Scheduled Chats… opens a window on that list.
- **After a run.** The chat is marked unread. A run that ends waiting on the person (a question, a permission card, a sign-in) sends a notification saying so; asks wait in the chat as they do now.
- **Missed and late runs.** A run whose time passed while the computer was asleep or the app was closed runs once when it can (see Catch-up), and its line says when it was due and when it ran. A slot skipped because the last run was still going says so in the chat.

## How a run works

The scheduler lives in the main process and owns nothing but timing; a run is an ordinary turn started on the chat, as a reply from the phone is.

- **Next time.** Next-slot math comes from `croner` (no cron string is ever shown or stored as the person's words; the stored schedule is a small structured value the card renders). The timer is re-armed at most every 60 seconds and compares wall-clock time against a monotonic clock, so a clock change or a sleep is noticed on the next tick (OpenClaw's `cron` does the same).
- **Catch-up.** On launch and on a full wake, a chat whose slot passed runs once, for the most recent missed slot, if it was missed within the last 7 days; older misses are recorded as skipped. This is Claude Code Desktop's rule. Never a run per missed slot.
- **Dark wakes.** A run never starts in a macOS maintenance dark wake: the computer is back asleep in seconds ([A sleeping Mac answers in dark wakes](../findings/a-sleeping-mac-answers-in-dark-wakes.md)). The device status file already knows when one is under way.
- **No pile-up.** A chat runs at most one scheduled turn at a time. A slot that comes while the last run is still working, or while the person is mid-turn in that chat, is skipped and noted, never queued.
- **The app must be running.** The app runs schedules only while it is open. On macOS it stays in the Dock when the last window closes (`quitsWithLastWindow` in `apps/studio/src/electron-main/lib/quit.ts`); on Windows and Linux closing the last window quits it. Keeping it alive behind a menu bar or tray icon, and starting it at login (`app.setLoginItemSettings`, read back with `wasOpenedAtLogin`), is required before scheduled chats ship, on every platform: nobody should set a schedule and then close the last window without knowing the app quit. The first time closing the last window (or ⌘Q on macOS) leaves the app running with something scheduled, a notification says it is still running and how to quit; the icon's Quit asks first and says how many scheduled chats won't run.
- **Nothing wakes the computer.** Waking a Mac on a schedule needs root (`pmset`, `IOPMSchedulePowerEvent`), Windows Modern Standby stops desktop apps, and Linux freezes user space. A `powerSaveBlocker` holds the computer awake only while a run is working.

## A page with no window

Many scheduled jobs need a web page, and today a run can't get one:

- An agent's page opens only in its chat's tab group, and a chat with none is refused with `NO_CHAT_TAB` (`apps/studio/src/client/components/window/agent-opens.ts`). A scheduled chat nobody has open has no tab group.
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

- **One start at a time.** Scheduled starts go through one first-in, first-out queue: nothing starts while memory reads low, one run at a time until its turn is under way, and at most one start every 60 seconds. Kangentic added this after three unattended starts at once all died overnight (`src/main/workflows/workflow-memory-gate.ts`). Studio already reads the system's own memory level (`apps/studio/src/electron-main/browser-view/memory-level.ts`). This also paces catch-up when several chats missed their slots.
- **What a run ended on.** `settleIsNews` (`packages/workspace/src/lib/chat/chats.ts`) knows only who stopped a turn, so a run that ends on a plain question reads the same as one that finished. After a scheduled run, one call to a small model sorts the last reply into done, still working, waiting on a person, or stalled, and that verdict decides the notification. Ask for the reason before the verdict: Kangentic measured a small model going from 3 misses in 22 to none in 66 once the reason came first (`src/main/automations/condition-check/condition-prompt.ts`). Scheduled runs only, since it costs a call per turn. (Kangentic's own workflow tasks mark themselves with a `Needs owner:` line instead; its model check is for board columns, `src/main/automations/turn-end/column-stop.ts`.)
- **Bounded recovery.** A stalled run gets at most 4 nudges, then one "stalled" notice, and a turn that has written nothing for too long is interrupted (Kangentic's `docs/architecture/workflows/workflow-engine.md`, recovery and hung turns).
- **A cap on chat and task messages.** A chat and its task can message each other with no limit today. A sliding window per receiving session, Kangentic's 30 sends per 5 minutes (`src/main/agent/mcp-http/session-send.ts`), stops two sessions trading messages all night without slowing real work, since each hop costs a whole turn. Studio's tasks can't start tasks, so its hop-depth limit isn't needed.

## Storage

The schedule is a new synced store (`schedules`, [synced stores](../architecture/synced-stores.md)) keyed by chat, with the structured schedule, paused or not, and a `device` field naming the one computer that runs it, as a phone's draft names the computer that sends it. Every device shows it; only the named one runs it. A run's line and a skipped slot are records in the chat like any other turn. Last run and next run are computed, not stored.

More than one computer is still new ground and needs its own review before a schedule can move between computers or one can take over for another that has been gone.

## What the agent is told

- The system prompt's line that nothing of the agent's runs later than a command it left running changes to name scheduled chats, and the agent gets a `schedule` command to set, change, pause and remove its chat's schedule, which shows the card.
- The shell keeps refusing `cron`, `launchctl` and the rest: a schedule goes through the app, never the computer's own scheduler.

## Not in phase one

- **Triggers other than time.** File watchers fire only while the app runs on that computer and fire on every save and sync; events from connected apps need apps that send events, and few do. Checking on a schedule ("every 30 minutes, look for new mail from…") covers most of it. If a plain-language condition ever joins time, it is checked by a small model with the reason asked for before the yes or no, as above.
- Keeping the computer awake, or waking it, beyond a run already under way.
- Running on a computer in the cloud.
- Computer use beyond the browser (agent-desktop is the chosen layer, separately).

## Prior art

- OpenCode's Automations: a scheduler in the server process re-reads its table at least every 30 seconds, skips missed slots so downtime runs once, and takes a leader lease; triggers are a time, an interval, cron, or an MCP event; no notification.
- Claude Code Desktop: one catch-up run for the most recent miss within 7 days, with a notification; keeping the computer awake can't beat a closed lid.
- Codex: no catch-up.
- OpenClaw `cron`: 60-second maximum timer, clock-jump detection, at most 5 missed jobs at startup then 5 seconds apart, deterministic jitter, skip while running.
- Kangentic: the page handoff, memory gate, turn-end check, recovery and send cap above.
