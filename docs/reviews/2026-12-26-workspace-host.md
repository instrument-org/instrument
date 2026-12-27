# Workspace host full review

Reviewed: `e329693e59..f75b28d8ee` (`main...workspace-host`, 504 non-merge commits, 1,028 files changed, +62,734 / -10,060 lines)

Incremental full review of the `workspace-host` branch against `main`, split into six areas and calibrated against `REVIEW.md` and `docs/architecture/threat-model.md`. Findings are verified against the branch source and prior review history before being recorded below.

## Progress

- [x] 1. Process lifecycle, supervisor, watchdog, quit, and upgrade
- [x] 2. Host-main protocol, wire errors, crossing, and main-contract / main-state
- [x] 3. Renderer host-link, window ports, reconnect/resubscribe, and client state
- [x] 4. Data, local records, drafts, bookmarks, schedules, and notifications
- [x] 5. Browser bridge, CDP, tab guests, and pictures pipeline
- [x] 6. Apps, credentials, sandbox, bash-worker, AI gateway, and packaging

## Findings

### A. Cut-off workspace queries with custom query keys never refetch after a host restart

- Status: fixed `00c90929c5`
- Severity: Important
- Where: [host-link.ts:316](/apps/studio/src/client/rpc/host-link.ts#L316), [use-transcript-feed.ts:34](/apps/studio/src/client/components/transcript/use-transcript-feed.ts#L34)
- What: `refetchCutOffQueries` gates refetches on `isWorkspaceRead(queryKey)` (`Array.isArray(path) && path[0] === "workspace"`). Custom-keyed queries that call `rpcClient.workspace.*` — `["transcript-feed", id, sessionId]` and `["activity", "timeline", until]` — have a string first element, so if the host ends while their initial `.call()` is in flight (before `#following` starts) or stops and later restarts, they stay stuck in `status: "error"` after the new port arrives until remount.
- Fix: Drop `isWorkspaceRead` in `refetchCutOffQueries`; `link.hasOpenPortAfter(state.error)` already restricts to `LinkClosedError | WorkspaceStoppedError`, which only `HostLink` throws.
- Note: the Activity page showed no model requests until it was opened again; a transcript, which tries once more by itself, only where a second run ended under that try too. Only the link to the host throws the two errors, so the key no longer decides.

### B. `HostLink.stop()` leaves the dead port in `#current`, misclassifying calls sent before `MessagePort` close as `LinkClosedError`

- Status: fixed `f83d431725`
- Severity: Important
- Where: [host-link.ts:135](/apps/studio/src/client/rpc/host-link.ts#L135), [host-link.ts:185](/apps/studio/src/client/rpc/host-link.ts#L185)
- What: When the host stops for good, main sends `workspace-stopped` over Electron IPC while the port's `close` arrives over Mojo on a separate channel. `HostLink.stop()` sets `#stopped` and wakes waiters without aborting, closing, or clearing `#current`. Calls made in that window hit `#connection()`, dispatch onto the dead port, and fail with `LinkClosedError` instead of `WorkspaceStoppedError` (showing "This chat couldn’t open" + "Try again" instead of `<ChatsStopped />`), and `hasOpenPortAfter` still returns `true`.
- Fix: Abort and close `this.#current` and clear `this.#current = undefined` inside `HostLink.stop()` before `#wakeWaiters()`.
- Note: the window between the two is short, since both follow the process ending. The likelier way to the same wrong words was a read in flight as the last run ended: its port closed first, so it failed with `LinkClosedError`, and nothing made it again once main said no run follows. Such a read is now made again then, and fails as stopped.

### C. `ChatScreen` and `WindowShell` strand the user on a spinner or dead-end "Try again" when `chats.session` or `window.ensure` hits `WorkspaceStoppedError`

- Status: fixed `fc1c2c3775`
- Severity: Important
- Where: [chat-screen.tsx:99](/apps/studio/src/client/components/window/chat-screen.tsx#L99), [window-shell.tsx:516](/apps/studio/src/client/components/window/window-shell.tsx#L516)
- What: After the host stops for good, opening a chat absent from `chatListOptions` (e.g. archived or deep-linked) fails `workspace.chats.session` with `WorkspaceStoppedError`, but `ChatScreen` never checks `chat.error` and renders `<Spinner />` forever. Likewise, if `workspace.window.ensure` rejects with `WorkspaceStoppedError` (crash loop at launch or new window after stop), `WindowShell` renders "Couldn’t open the chat" with a "Try again" button and no sidebar or Restart action.
- Fix: Render `<ChatsStopped />` in `ChatScreen` when `chat.error instanceof WorkspaceStoppedError`, and inside `<WindowFrame>` in `WindowShell` when `ensure.error instanceof WorkspaceStoppedError`.
- Note: a chat the list has already said so, through its details; these two did not. A window whose own answer fails for any other reason still offers "Try again", and a chat whose session read fails for one still shows a spinner.

### D. `untilAborted` hangs if `signal` is already aborted on entry

- Status: fixed `7cfad8c913`
- Severity: Nit
- Where: [keep-listening.ts:55](/apps/studio/src/client/lib/keep-listening.ts#L55)
- What: `untilAborted` attaches an `"abort"` listener without checking `signal.aborted`. If `signal` aborts on the same tick `WorkspaceStoppedError` is caught, `"abort"` never fires and the promise waits for `portArrives`.
- Fix: Return `Promise.resolve()` immediately when `signal.aborted` is true.
- Note: nothing a person would see: a page whose signal has aborted gets the abort from `HostLink` before it could reach this wait, and what was left was one promise. The other waits on a signal that nothing else ends already look at it first.

### E. `HostSupervisor` still completes `hello`, links, and starts a workspace run after `quitting()` is called

- Status: fixed `55d1b41e74`
- Severity: Important
- Where: [workspace-host-supervisor.ts:326](/apps/studio/src/electron-main/lib/workspace-host-supervisor.ts#L326), [workspace-host-supervisor.ts:549](/apps/studio/src/electron-main/lib/workspace-host-supervisor.ts#L549), [create-workspace-actor.ts:634](/apps/studio/src/electron-main/lib/create-workspace-actor.ts#L634)
- What: When quit begins while a forked host is still loading its script or awaiting control `start`, `HostSupervisor.quitting()` sets `#stopped = true` and clears `#restartTimer` without killing an un-greeted child. If the child answers `hello` during quit teardown, `connection.onMessage` checks only `endedFor` (not `#stopped`), binds the run, starts the workspace actor and heartbeat, and triggers `startBackgroundWork` (which does not check `isQuitUnderWay()`), launching skill prep, Python base install, and record-arrivals mid-teardown.
- Fix: In `quitting()`, clear `#helloTimer` and kill `#connection` if `#greetedPid === undefined`. Bail on `this.#stopped` in the `hello` handler and `ask("start")` callback, and guard `startBackgroundWork` with `isQuitUnderWay()`.
- Note: `quitting()` is called only as the teardown begins, which nothing withdraws, so a host that has not answered `hello` is ended there. A host that has answered may still start its workspace, which the quit then stops; the background work after that start is what checks for the quit. A person would have seen nothing: work started mid-quit and cut off with the app.

### F. `workspace-host.ts` files a Help crash report (`recordFault`) for host ends during quit

- Status: not a defect
- Severity: Important
- Where: [workspace-host.ts:183](/apps/studio/src/electron-main/lib/workspace-host.ts#L183)
- What: During quit teardown, `ended(end)` receives `end.next === "quit"`. Line 177 excludes `end.next === "quit"` from `cutOff`, but line 183 checks `if (FAULTS.has(end.reason) || end.next === "none")` without excluding `end.next === "quit"`. When `workspaceHost.stop()` kills the host on Windows (`TerminateProcess(handle, 1)` -> `reason: "abnormal-exit"`, in `FAULTS`) or the host exits non-zero during quit, `recordFault(end)` records a spurious Help crash report.
- Fix: Guard line 183 with `if (end.next !== "quit" && (FAULTS.has(end.reason) || end.next === "none"))`.
- Note: no kill of the app's own is told as a fault. Electron ends the process on Windows with exit code 0, which Chromium reports as a clean exit, and elsewhere by signal, which it reports as `killed`; neither is in `FAULTS`. A host that shuts down when asked exits 0. A host that crashes during the quit is still told as crashed, and that report is wanted.

### G. `hostedLeases.acquire` still leaks a hosted limiter slot when aborted or released while `limiter.acquire` is resolving

- Status: fixed `57915d0df9`
- Severity: Important
- Where: [hosted-limiter.ts:66](/apps/studio/src/electron-main/lib/hosted-limiter.ts#L66), [hosted.ts:14](/packages/workspace/src/lib/workspace-host/main-contract/hosted.ts#L14)
- What: After `await limiter.acquire({ ...request, signal })` resolves, line 66 checks only `if (closed?.aborted)`, not `if (signal.aborted)`. If the host aborts and sends `leases.release({ lease })` (aborting `released.signal`) or oRPC aborts `options?.signal` in the microtask between `limiter.acquire` resolving and line 66 resuming, `releases.get(lease)` is still `undefined` during `release()`, and line 70 then inserts `release` into `releases` while oRPC discards the return value. The slot remains leaked until the host exits. (Follow-up to second review Finding E, `dfae514ef`.)
- Fix: Check `if (signal.aborted)` instead of `if (closed?.aborted)` at `hosted-limiter.ts:66`, calling `release()` and `signal.throwIfAborted()`.
- Note: it needs the give-up to reach main in the very turn the slot is granted, which is rare, but each slot lost that way stays lost until the host ends, and once they are all lost every request on Instrument's AI waits forever. The other callers that acquire a slot release it in a `finally`, whatever their signal does.

### H. `mainStateInbox.mainState` never applies `followTimeZone` on the initial snapshot

- Status: fixed `30e75444b8`
- Severity: Important
- Where: [main-state.ts:8](/packages/workspace/src/lib/workspace-host/internal/inbox/main-state.ts#L8)
- What: `mainStateInbox.mainStateChanged` calls `followTimeZone(message.changed.timeZone)`, but `mainStateInbox.mainState` only calls `mainState.set(message.state)`. If the system time zone changed before a host starts or restarts and main already holds the new zone, main never sends a `mainStateChanged` for it, leaving the host process stuck on V8/ICU's cached zone for its entire lifetime (affecting scheduled chats and date formatting).
- Fix: Call `followTimeZone(message.state.timeZone)` inside `mainStateInbox.mainState`.
- Note: the host has to have read its zone before the change and main to have sent its state after it, so the window is the seconds a host takes to start, as on a computer that changes zone on waking. Such a run kept the old zone until it ended: scheduled chats at the old hours, and dates and the shell's `TZ` in it.

### I. `heardUntil` in `main-contract/copier.ts` leaks a listener and unbounded publisher when `signal` is already aborted, and drops abort cleanup on `.return()`

- Status: not a defect
- Severity: Important
- Where: [copier.ts:23](/packages/workspace/src/lib/workspace-host/main-contract/copier.ts#L23)
- What: If a copier stream call's `AbortSignal` is already aborted by the time `heardUntil` runs in main, line 32 registers `stop = listen(...)` on main's singleton `CopierClient` and line 35 calls `signal.addEventListener("abort", stop, { once: true })` (which never fires for an already-aborted signal). If oRPC aborts before pulling from the returned generator, `finally { stop(); }` never executes, permanently leaking the listener and its `maxBufferedEvents: Infinity` `EventPublisher`. On normal generator `.return()`, `finally` also omits `signal.removeEventListener("abort", stop)`.
- Fix: Return an empty async generator immediately when `signal.aborted` is true at entry, and call `signal.removeEventListener("abort", stop)` in `finally`.
- Note: oRPC's `EventPublisher.subscribe` throws for a signal that has already aborted before anything is listened to, so nothing is registered. A stream dropped before it was read is stopped by the abort listener, and the listener a normal end leaves on the signal goes with that call's signal.

### J. Wave 1 Nits (lifecycle & protocol)

- Status: declined
- Severity: Nit
- Where: [workspace-host-client.ts:576](/apps/studio/src/electron-main/lib/workspace-host-client.ts#L576), [quit-workspace.ts:158](/apps/studio/src/electron-main/lib/quit-workspace.ts#L158), [upgrade-workspace.ts:266](/apps/studio/src/electron-main/lib/upgrade-workspace.ts#L266), [control.ts:196](/packages/workspace/src/lib/workspace-host/internal/control.ts#L196), [shell-from-main.ts:145](/packages/workspace/src/lib/workspace-host/shell-from-main.ts#L145)
- What: (1) `whenHostReady()` takes no `AbortSignal`, so aborted `hostChanges` subscribers leak entries in `startWaiters` while no host is running. (2) `stopAgents` and `closeBrowserSessions` arm `AbortSignal.timeout` with the exact same duration as XState's `after` timers, which can skip `reportAgentsStopTimeout`/`reportBrowserSessionsTimeout` on timer jitter. (3) `captureStepFailure` in `upgradeWorkspace` sends duplicate `WorkspaceNotStartedError`s to Sentry per step instead of rethrowing immediately when the host stopped for good. (4) `control.ts:196` calls `void startRecordArrivals(...)` without `.catch(...)`, turning startup failures into unhandled rejections instead of publishing `WireError` on the stream. (5) `startShell` leaks an already-granted shell port if `main.shell.start` rejects after the port arrives, and hangs `lastStart` if the port grant never arrives.
- Declined because: only (1) is a fault, and it costs less than a fix. (1) leaves one small closure for each subscriber that stops while no host runs, all of them dropped as the next run starts. (2) is not a defect: the machine arms its timer first in the same turn, equal timers fire in the order they were set, and both reports arrived in every quit of a probe against the machine with real timers. (3) is not a defect: those captures are kept on this computer and collapse into one entry by fingerprint, and ending the upgrade early would skip main's own steps after it, which do not need a host. (4) is not a defect: `startRecordArrivals` handles the failure of each read and watch it starts, so it does not reject. (5) is not a defect: main grants the shell's port as the last thing before it answers, so the call fails after its grant only when the link, and the host with it, is gone.

### K. `describeFeedback` and `chatOfFeedback` call `hostClient()` outside their `isWorkspaceNotStarted` guards, breaking Send Feedback before a host starts

- Status: fixed `242fd0ccf7`
- Severity: Important
- Where: [problem-reports.ts:892](/apps/studio/src/electron-main/lib/problem-reports.ts#L892), [problem-reports.ts:951](/apps/studio/src/electron-main/lib/problem-reports.ts#L951)
- What: Before setup places a workspace or on the missing Instrument folder screen, `hostClient()` throws `WorkspaceNotStartedError` synchronously (`!hostStartedOnce && !hostExpected`). Both `describeFeedback` (line 892, above its `.catch` on line 896) and `chatOfFeedback` (line 951, one line above its `try` on line 952) call `hostClient().internal` outside their `isWorkspaceNotStarted` handlers, so Send Feedback fails instead of falling back to `memories = []` / `chat = undefined`.
- Fix: Move `hostClient()` inside the `try` block in `chatOfFeedback` and inside an async helper or `try/catch` for `memories` in `describeFeedback` (matching `reportKnownValues`, `chatModelOf`, `recentActions`, and `appAccounts`).
- Note: real before setup has placed a workspace and where the Instrument folder is missing. The dialog still sends the words, but with no diagnostics. The same call sat outside its handler in the listener for the computer waking (`index.ts`), where it was an uncaught exception in main each time the computer woke with setup open; it is fixed with these.

### L. Held purged chats and unfinished trash notes are stranded across a workspace-host crash/restart

- Status: fixed `38774f96ba`
- Severity: Important
- Where: [copier-client.ts:181](/packages/workspace/src/lib/local-records/copier-client.ts#L181), [copier-client.ts:268](/packages/workspace/src/lib/local-records/copier-client.ts#L268), [copier.ts:74](/packages/workspace/src/lib/workspace-host/main-contract/copier.ts#L74), [copier-from-main.ts:88](/packages/workspace/src/lib/workspace-host/copier-from-main.ts#L88)
- What: (1) When the copier reports a purged chat via `held`, host run 1's subscription drains `#heldUnheard`. If host run 1 crashes before calling `judged(chatId, stays)`, host run 2 subscribes to main's still-running `CopierClient`, where `#heldUnheard` is empty and the copier still has `chatId` in `HeldChats.#said`, so `held` is never re-emitted and the chat stays stranded until the whole app restarts. (2) If host run 1 calls `chatTrashing(chatId)` (writing `trashedDir/<chatId>`) and crashes before moving `chats/<chatId>` to Trash or calling `chatTrashed`/`chatPutBack`, `#dropUnfinishedTrashNotes()` only runs in `CopierClient.start()`, so the stale trash note causes the copier to ignore `chatId` (no sync in or out) until the whole app restarts.
- Fix: Track unjudged held chats in `CopierClient` until `judged(chat, ...)` is called so reconnecting hosts receive them, and run `#dropUnfinishedTrashNotes()` when a new host run starts after a previous run ended.
- Note: only the second half is a defect, and it lasted an hour at most, not until the app restarts: the copier drops a note older than `TRASHING_MS` where the chat is still here. The first half is not one: every look through the whole folder names each held chat again (`sayHeld({ every: true })`), a minute apart where another device uses the workspace, which a purge by one means it does.

### M. Cut-off scheduled runs are lost if the restarted host crashes before `started.start(cutOff)` finishes

- Status: fixed `bfd3d6c0c7`
- Severity: Important
- Where: [start-schedules.ts:109](/apps/studio/src/electron-main/schedules/start-schedules.ts#L109), [run-schedules.ts:157](/packages/workspace/src/lib/schedule/run-schedules.ts#L157)
- What: On host restart, main sends `cutOff` via `await host.internal.schedules.start({ cutOff: takenUp, deviceId })` and immediately deletes every chat in `takenUp` from `cutOff`. On the host, `startScheduler` is synchronous and kicks off `started.start(cutOff)` fire-and-forget; `started.start` must await `listSchedules()` and `lastRunPart(chatId)` before publishing `{ type: "underWay", runs }`. If host run 2 crashes in that window, both `cutOff` and `underWayInRun` in main are empty, so host run 3 never checks or nudges the cut-off run.
- Fix: Have `startScheduler` / `internal.schedules.start` await the `listSchedules` + `takeUp` phase before resolving, or only delete a chat from `cutOff` once confirmed in `underWay`.

### N. Process-global `refusedOpens` in `watcher-worker/client.ts` poisons later watches after a folder is created or recreated

- Status: fixed `468fc4f96c`
- Severity: Important
- Where: [client.ts:123](/packages/workspace/src/lib/watcher-worker/client.ts#L123), [client.ts:248](/packages/workspace/src/lib/watcher-worker/client.ts#L248)
- What: When a worker `fs.watch(dir)` fails at open (`atOpen: true`, e.g. `ENOENT`), `refusedOpens.set(dir, error)` caches the error process-wide. `folder-watch.ts` sees the folder is gone and switches to `afterFolderAppears` without calling `arm()`, leaving `dir` in `refusedOpens` indefinitely. When `dir` is later created/recreated, `watch(dir, ...)` hits the stale `refusedOpens` entry and synchronously throws `ENOENT`, causing `folder-watch.ts` to leave `dir` unwatched.
- Fix: Drop the sticky process-global `refusedOpens` map (or expire entries after a short window / scope retries per caller).
- Note: the entry was thrown once and then gone, so a folder missed its watch until a later read found a change in it: up to a minute late in `watchFolder`, and in Files a folder read every 4 seconds rather than watched while it stayed open.

### O. Race between `schedules.runs` and `events.chatSettles` drops scheduled-run completion notifications when the app is in front

- Status: superseded `393d21fe07`
- Severity: Important
- Where: [agent-completion-notifications.ts:551](/apps/studio/src/electron-main/lib/agent-completion-notifications.ts#L551), [agent-completion-notifications.ts:624](/apps/studio/src/electron-main/lib/agent-completion-notifications.ts#L624), [start-schedules.ts:118](/apps/studio/src/electron-main/schedules/start-schedules.ts#L118)
- What: On the host, `run-schedules.ts` hears `chatSettles` in-process and immediately publishes `{ type: "underWay", runs: [] }` on `schedules.runs` once `checkRun` resolves (fast for `"waiting"`/`"stalled"`). Main consumes `schedules.runs` and `events.chatSettles` on two independent IPC streams. If `{ type: "underWay", runs: [] }` arrives and clears `underWay` before `showNotification` calls `isScheduledRunUnderWay(id)`, `scheduled` reads `false` and `canShowAgentCompletionNotification` suppresses the notification when the app is in front.
- Fix: Carry `scheduled: boolean` on the `chatSettles` event itself (captured in the host) instead of reading `isScheduledRunUnderWay(id)` from a separate IPC stream in main.
- Note: the news of a chat settling carries `scheduledRun`, read in the host as the chat settles, so nothing in main reads it from another stream.

### P. `Page.startScreencast` resolving after the host link closes leaves `entry.screencasting = true` permanently

- Status: superseded `b69ff7a858`
- Severity: Important
- Where: [manager.ts:3019](/apps/studio/src/electron-main/browser-view/manager.ts#L3019), [manager.ts:3032](/apps/studio/src/electron-main/browser-view/manager.ts#L3032)
- What: When `sendCommand(targetId, "Page.startScreencast", ...)` awaits `wakeGuest` on a sleeping guest and the host link closes before `wakeGuest` resolves, the `closed` abort handler calls `stopScreencast(entry)` while `entry.screencasting` is still `false`. When `wakeGuest` then resolves, `startScreencast(entry)` sets `entry.screencasting = true`, and the `closed.aborted` cleanup branch only runs `undoLeftOnPage(late)`, which does not include `Page.startScreencast`. `entry.screencasting` stays `true`, preventing the guest from sleeping until the tab closes.
- Fix: In the `closed.aborted` branch of `sendCommand` (`manager.ts:3032-3043`), call `stopScreencast(entry)` when `method === "Page.startScreencast"` (matching `capture.hold`).
- Note: page recording is gone, and main refuses `Page.startScreencast`. What a link still leaves held on a page late is let go of where it lands after the close: a capture's hold, and the settings `undoLeftOnPage` puts back.

### Q. `whenTargetDestroyed` hangs if called with an already-aborted `AbortSignal`

- Status: fixed `d384ab538b`
- Severity: Important
- Where: [manager.ts:2793](/apps/studio/src/electron-main/browser-view/manager.ts#L2793)
- What: `whenTargetDestroyed(targetId, signal)` registers `onTargetDestroyed(targetId, resolve)` and `signal.addEventListener("abort", ..., { once: true })` without checking `signal.aborted`. If `signal` is already aborted on entry (e.g. `closed` already fired), the `"abort"` listener never fires, leaving the promise pending and leaking the destruction listener and served RPC call until the tab closes. (Also, when the target is destroyed first, the `"abort"` listener is not removed.)
- Fix: Reject immediately before registering `onTargetDestroyed` when `signal.aborted` is true, and remove the `"abort"` listener when `resolve` runs.
- Note: nothing a person would see: a call and its listener kept until the tab closes.

### R. `visiblePieceOf` treats clips larger than the visible viewport as visible when `clip.scale < 1`, truncating the capture

- Status: fixed `3568f35352`
- Severity: Important
- Where: [capture-clip.ts:113](/packages/workspace/src/lib/pictures/capture-clip.ts#L113), [capture-clip.ts:196](/packages/workspace/src/lib/pictures/capture-clip.ts#L196)
- What: `visiblePieceOf` computes `width = Math.floor(viewport.clientWidth / clip.scale)` and checks `clip.x + clip.width <= viewport.pageX + width`. When `clip.scale < 1` (e.g. `0.5` on a `1000px` viewport, giving `width = 2000`), a clip extending past `viewport.clientWidth` passes `inside`, so `captureClip` sends `captureBeyondViewport: false` and Chromium truncates the capture to the visible viewport.
- Fix: Bound `inside` by `Math.min(viewport.clientWidth, width)` and `Math.min(viewport.clientHeight, height)` (and guard non-positive/non-finite `clip.scale`).
- Note: confirmed with a capture in the app. agent-browser only ever asks for a scale of 1, so it takes a script of the agent's own over the browser's debugging address to reach it.

### S. `srgbConversionOf` throws `RangeError` on a truncated single-gamma (`count === 1`) ICC `curv` tag

- Status: fixed `c4fb576ee7`
- Severity: Important
- Where: [srgb.ts:70](/packages/workspace/src/lib/pictures/srgb.ts#L70)
- What: `curveOf` checks `body.length >= 12` and then enters `else if (count === 1)` and calls `body.readUInt16BE(12)` without verifying `body.length >= 14`. A 12- or 13-byte `curv` tag throws `RangeError` and aborts `joinedPng`/`joinedBitmap` instead of returning `undefined` and falling back to copying color chunks.
- Fix: Guard `else if (count === 1 && body.length >= 14)`.
- Note: a nit rather than Important: the only profiles read are ones Chromium wrote, whose curves are whole.

### T. Wave 2 Nits (data, browser, pictures, and docs)

- Status: fixed `a541f12d95`, `8245758e9b`, `3ede35945a`
- Severity: Nit
- Where: [refused-files.ts:119](/packages/workspace/src/lib/refused-files.ts#L119), [browser-events.ts:84](/packages/workspace/src/lib/browser-events.ts#L84), [run-job.ts:89](/packages/workspace/src/lib/pictures/run-job.ts#L89), [png.ts:266](/packages/workspace/src/lib/pictures/png.ts#L266), [threat-model.md:70](/docs/architecture/threat-model.md#L70)
- What: (1) `isRefusedByName` compares raw `root.length` instead of `opened(root).length` (20-char skew on macOS `/System/Volumes/Data`). (2) `browser-events.ts:84` passes abort rejections to `captureException` without checking `!stopped.signal.aborted`. (3) `runPictureJob` leaks the `waiting` entry and worker `ref()` if `thread.postMessage` throws synchronously. (4) `chunksOf` pushes truncated `whole` slices when `at + 12 + length > bytes.length`, and `pngIccProfile` calls `zlib.inflateSync` without bounds check or `try/catch`. (5) `docs/architecture/threat-model.md:70` still states window pictures are blanked in the main process, whereas `window-picture.ts:143-155` now fetches raw pixels into the workspace host and blanks them in the host's picture worker.
- Note: (1), (3) and (5) fixed. (2) is not a defect: the host's `whenTargetDestroyed` never settles once its signal aborts (`browserFromMain`), so no abort reaches the report. (4) is left as it is: the only PNGs read are captures Chromium has just encoded, and one cut short fails in `pngRows` whatever these two answer.

## Confirmed tradeoffs

- **Privilege & secrets boundaries:** Main rejects subframes and non-app windows on port requests; host window ports mount only `{ workspace: workspaceRouter }` (never `internal`) with `webContentsId` bound from main's grant; `CredentialsState` pushes only OAuth redirect/relay URLs while secrets remain in main's stores; `noElectronInWorkspace` and `MAIN_STARTUP_BANS` enforce zero `electron` imports in `packages/workspace` and `packages/ai-gateway`.
- **Run-ordering & orphan prevention:** `HostSupervisor` clears `#connection` only in `onEnd` and emits `emitHostEnd` synchronously before scheduling restarts; `watchParent` + worker-thread watchdog + control-port close prevent orphaned hosts across OSes; main tracks and tears down bash-worker subprocess trees and orphaned `agent-browser` sessions on host death (`endHostRunProcesses`).
- **Wire protocol & crossing errors:** Interceptor ordering (`stampInboxSeq` -> `throwWireErrors` -> `awaitInboxSeq` -> `rethrowWireErrors` -> `overPort`) preserves all 16 `CROSSING_ERRORS` classes (including `DocumentChangedError`); `inboxInSeqOrder`'s `AsyncLocalStorage` re-entrancy guard prevents deadlock without weakening ordering for background work.
- **Drafts, bookmarks, login-item sync, and reconnects:** `waitingBatches` replay in `serve-drafts.ts` and `serve-bookmarks.ts` is idempotent; `liveHasScheduledChats` waits for `allRead` before emitting `false`; revision-0 reconnects (`use-refresh-projects-on-change`, `use-refresh-skills-on-change`, `use-task-background-processes`) use `structuralSharing: false`; `stackedPng` zero-decode vertical stitching and `deflateInBands` streaming compression are mathematically sound.

## Not covered

- Running the app, packaged builds, Windows and Linux runtime checks.
