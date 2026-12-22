# Run the workspace in its host process

Status: open. Stages A to D are built: main always runs the workspace in its host process, with no flag, and Scheduled Chats has no flag either. Left before it is done: the slower launch a 2018 Intel Mac shows with the host, the copy a host crash shows, which waits on the owner, and the open questions below. This is step 5 of [moving the agent turn off the main thread](agent-turn-off-the-main-thread.md), the step that moves the workspace actor into the utility process step 3 built, plus what steps 6 and 7 need from it. That plan owns the direction and the survey; this one owns the build: what crosses the boundary, in what order, what happens to the protections main has grown, and how the move is measured before it becomes the default.

## Why

Main runs the whole workspace: the actor, every tool, the records and `workspace.db`, the model stream, the workspace server with the CDP bridge and the mounted ai-gateway. Any synchronous stall in that code freezes every window, and a runaway one (a turn whose memory grows without bound, a parse that never yields) takes the app down with it. Every comparable app surveyed runs its agent outside the Electron main process. After the move, the same stall makes one workspace slow while the windows, menus, dictation pastes and quit stay responsive, and a runaway host can be killed and restarted without the app.

## What the move does not change

The host is still one JavaScript thread serving every chat in its workspace. A synchronous walk in one chat's turn still delays every other chat's stream, Stop and record writes in that workspace. So the move protects the window, not one chat from another, and almost every protection below stays.

## The boundary, measured

Stage A counted every value main imported from the workspace package, sorted as pure (either process can import it) or reaching the running workspace, with the files that import each, and held the count to a list that only shrank (step 4 below). Reaching values become calls to the host or move into it (actor start and teardown in `create-workspace-actor.ts`, the boot migrations in `upgrade-workspace.ts` but `settleDrafts`, which stays since main owns drafts); about 14 of them only read config main itself supplied and become pure once the values are arguments.

`src/shared` and the preload import only pure values: types, schemas, constants and helpers that read nothing of the running workspace. The window's lint rules hold `src/shared` to that too, as they hold `src/client`.

Main also reached the running workspace without importing a symbol: nine in-process `call(workspaceRouter.*)` sites, the actor ref (`workspaceRef.send` in `stores/workspace/tab-guests.ts`, `stopAgentsForQuit(actor)`, `attachChats(actor)`), and Studio routes that read main's own callbacks back out of `context.workspaceConfig` (`rpc/routes/gateway.ts`, `apps.ts`, `debug.ts`).

The other direction is larger than the parent plan says. The actor's input (`WorkspaceConfig`, `packages/workspace/src/types.ts`) carries about 44 functions and services from main, not nine, and many are synchronous.

## Interfaces

Both directions are oRPC over the port step 3 established, so each side gets a typed client from a router it already has or a small new one. That replaces the parent plan's `ProxyChannel` idea: the typed interface already exists, and the renderer already speaks it. Buffers travel as `ArrayBuffer`s in the structured message on the `MessagePort`, copied, never Base64: `MessagePortMain` transfers ports, not buffers.

### Host serves, main calls

The workspace router, plus internal procedures main needs and the renderer must never reach. Grouped by who uses them:

- **Apps** (41 symbols, 11 files; `rpc/routes/apps.ts` alone uses 40): listing, adding, removing and renaming apps, setup steps, tests, MCP tool calls (one `callMcpTool` in place of the `withAppMcpClient` closure), OAuth state, Mac app status. One owner because it is `heldStore("apps")` plus module state the agent's capabilities read. The route keeps its main-only half (opening a browser, the auth callback server, the steps window, sign-in cookies) and calls the host for the rest.
- **Chat reads** (12 symbols): chat folders, sessions, asks, drafts in a chat, the developer-details text, plus the nine router calls main makes today (`chats.byId`, `chats.ensure`, the alive counts, `message.list`, `message.create`, `window.ensure`, `permissions.answer`).
- **Projects**: list, create, update, details. `heldStore("projects")`.
- **Activity log**: record, read, count, clear, CSV. The action log writer plus the `workspace.db` activity table.
- **Settings that rewrite the running config**: `allowProgramsWithoutSandbox` and the sandbox simulation.
- **Host control**: start, the boot migrations, interrupt tasks for quit, kill background processes, list them, dispose records, shut down.

### Host to main, one way

An event stream for what main reacts to today through `publisher`: record changes, chat settles, turn ends, task asks opening, app list and catalog changes, and agent activity on a tab.

### Main to host, one way

An inbox for what main tells the workspace: signed in, a connection noted, which workspace is in front, the served app catalog, a person's action, a tab the person used or a page opened, a page download or refused picker, look again at bundled Mac apps.

### Main serves, host calls

The 44 entries of `WorkspaceConfig`, grouped into services: browser views (all of `BrowserConfig`, about 30 methods), tab host (window for a chat, a chat's tab, tabless pages, the window camera), app credentials and OAuth storage, models (provider configs, model cache and routes, the hosted limiter, web search, token refresh, the signed-in user), preferences and flags, the Mac bridge, trash, person data (history, browser sites, location), drafts, printing, telemetry, refused files. Paths and binaries stay plain values in the start message.

## The hard parts

### Synchronous answers across the boundary

A cross-process call is asynchronous, and both sides make synchronous calls today.

The host asks main synchronously for: provider configs (`getAIProviderConfigs`, 84 references across the workspace and ai-gateway), model cache and route reads, preferences (`may*`) and feature flags, `windowForChat`, `chatTabOf`, `tablessPages.list`, the browser getters (`getTargetMeta` runs on every inbound CDP command), person history, the hosted limiter's snapshot, the OAuth URL builders.

Main asks the host synchronously for: the save path of an agent's download inside `will-download`, which must be set before the handler returns (`browser-view/downloads.ts`; it already has an asynchronous route, canceling a download and starting it again once the place is known, `startAgainWhereAnswered`, so either that or a pushed snapshot of the agent's download places serves), and the last agent activity on a tab, read by the history recorder (`manager.ts`) and an IPC handler (`page-edits.ts`).

Rule: state that changes rarely is pushed as a snapshot the receiving side reads synchronously (provider configs, preferences, flags, model routes, which chat drives which tab, the work folders root, per-tab agent activity). State that changes per call becomes an `await` at the call site. Each conversion is done in-process first (stage A below), where a wrong ordering shows up as a test failure rather than a race.

### Objects shared by reference

Closures passed as arguments (`notePersonUsedTab(targetId, () => keptOpenerOfTab(...))`, `openTabGuest`'s `register`, `registerInstalledApps(findInstalledMacApps)`, `startRecordArrivals({ onError })`, the browser `subscribeEvents` and `onTargetDestroyed` listeners) become values or event subscriptions. `windowCamera.capture` names the frame it took, and a second call (`windowCamera.frame`) answers that frame's pixels, which the host blanks. The `hostedLimiter` is shared with main's other hosted calls, so acquire and release become a two-step call that carries the abort signal. A call can come back into the host on its way out (`disconnectApp` calls `appChanged`), so neither side may hold a lock across a call.

### Process-wide state

- **`getWorkspaceConfig`** is set where the actor starts and read by 183 workspace files. Every main-side workspace call relies on it being set in main today; `hasWorkspaceConfig` changes behavior silently when it is not (`nativeSandboxOff`, `recordsCopyOf`). After the move main has none, so each such call becomes a host call or takes its values as arguments.
- **Synced stores.** Main opens `bookmarks`, `guides` and `onboarding`; the workspace opens `apps`, `projects`, `memory` and `dismissals`. But main also calls `listApps` and `listProjects` directly, which opens the workspace's domains in main. After the move that is two processes appending to one device file, which loses data. Those calls go through the host before the host owns the stores.
- **Chat records.** Main must stop calling `chatRecords()`, or two processes write one device's logs. Its guard refuses worker threads and a process that said `keepRecordsOnMain`, as the shell's does; main says neither once the records leave it, so the import guard below is what catches this.
- **The records copier** is spawned by main and both sides use its one client, installed only in main (`records-copier.ts`). Where no client is installed but a workspace config is set, `recordsCopyOf` (`local-records/held-copies.ts`) builds an in-process copy of its own for the same device and folder, so a host started without a client would quietly run a second sender racing the copier's, duplicating or tearing lines. Main keeps spawning the copier, since on macOS it runs through the launcher that makes a read of an evicted file fail at once, which wraps a spawned Node and not a utility process; a spawned child's only channel is its `ipc` pipe, so no `MessagePort` reaches it. The host installs a client whose calls and status main relays over the main port (the traffic is a look, a flush and status changes, not the lines themselves) before the actor starts, and in the host the in-process fallback throws rather than building one.
- **Private chats** are known only in the process that made them (an in-memory index in `record-folders.ts`, never read from disk). After the move main's copy is empty, so every privacy check main makes (which window and browser session a chat's page opens in, whether a notification names the chat, whether a problem report strips its id) reads a snapshot of the private chat ids the host pushes, and a check with no snapshot yet answers private, never the reverse. Private chats run in the same host, since a private agent reads the normal chats, Memory and Skills. Main runs `sweepPrivateSession` once at launch, before the host forks; deleting the private chats at session end and the quit's `endingPrivateSession` stage become host calls with their own deadline. A host that crashes forgets its private chats, as Incognito does, and main tells the private windows so.
- **Scheduled chats** move into the host: what is due, the run verdict and the wake are workspace logic. Main keeps `powerSaveBlocker`, held while the host reports a run under way, and forwards `powerMonitor`'s `resume`. The menu bar app runs with no window, so main holds a host connection of its own for the chat list the tray shows rather than borrowing a window's.
- **Main's own stores read the workspace config.** `runningDevicesFolder()` calls `getWorkspaceConfig()`, and main's device status, tab groups file, bookmarks and drafts reach it through that; the quit's last step writes the tab groups file and the device status before `app.exit`. With no config in main those throw and the quit falls to the watchdog. Main gets a place of its own (device, root folder, copier client) that does not depend on the workspace config.
- **The app catalog** is read by both: each keeps a copy, and main forwards the served catalog.
- **Module state that moves**: the actor ref global, the tab-activity maps, browser agent activity, connection drops, the in-front workspace, the sandbox simulation, the action log writer. Main writes to them through the inbox.
- **Per-process setup the host repeats**: the undici proxy dispatcher (with an asynchronous proxy lookup that asks main, since `session.resolveProxy` is main's), `installAISDKWarningLogger`, `startLoginShellPath`, the bash and html-to-markdown worker factories.

### Utility process differences

- **`process.execPath` is Electron's Helper binary** in a utility process, as the shell's own process found. The workspace uses it to run `node`, pnpm, the agent-browser plugin, the Mac apps server, and in the Seatbelt program list, so main passes the app's own path in the start message, as it does for the shell.
- **`PATH`**: main rewrites `process.env.PATH` after setting up its bin directory (`setup-bin-directory.ts`), and the login shell's answer rewrites it again (`login-shell-path.ts`), and the workspace package reads that global wherever it starts a program. A host forked from main would inherit whichever of the two rewrites had happened by then. Stage A item 5 makes the PATH programs run with a value the workspace package owns, so the host inherits the launch PATH whenever it forks, runs the login-shell lookup itself, and nothing depends on the order.
- **No `session`**: the model proxy's requests have no HTTP cache, which is fine for streamed POSTs. Decide it on purpose for anything else the host fetches.
- **Logs**: the host's stdout and stderr are inherited, so the workspace's `console.warn` lines bypass electron-log. Forward them over the port to main's logger.
- **Never `disclaim`**, which would put the host outside the app's folder grants. **stdin is `ignore`.**
- **Native code** stays in main: `instrument-mac.node` and koffi are reached through the Mac bridge. The workspace package has none of its own; `node:sqlite`, worker threads, child processes and a loopback listen all work in a utility process.

### Large payloads

CDP results (screenshots, accessibility trees) and screencast frames cross the port once the workspace server moves, as do printed PDFs, app icons, the activity CSV and feedback pictures. Posting the buffers as they are makes that a copy, not an encode. Main does only what it alone can to a picture: a page's viewport and a window's frame cross as their pixels (`toBitmap`), a printed page as the PDF's bytes, and a capture larger than the viewport as the debugger's pieces while main holds the page awake (`BrowserConfig.capture`). The host's picture worker (`packages/workspace/src/lib/pictures/`) encodes, joins and blanks them and draws a PDF's pages, and the bridge answers agent-browser in base64 (`answerCapture`). Screencast frames (`agent-browser record`) are still encoded in main, a PNG every 100 ms while a recording runs. Their cost is the encode, which main pays however the frame then reaches agent-browser, so main serving the CDP WebSocket itself would not lower it. Answering them as pixels saves main only what `toPNG` costs past `toBitmap`, about 20 ms a frame on a page of text at 2x and about 150 ms on one of random pixels, for about 15 MB a frame across the port.

### Quit, crash and processes the agent started

- **Quit** (`quit-machine.ts`, `create-workspace-actor.ts`): teardown is a sequence of stages, each with its own deadline: the windows finish, the agents stop while everything they use still works, agent browser sessions close, pages close, then browser views go and the services stop (background processes, record arrivals, records, the copier's last send). The agents' stop, the browser sessions' close and the services' drain each become a host call between main's stages, keeping each stage's deadline, and main's browser service keeps answering until the agents' stop returns. After the drain main flushes the copier, asks the host to exit, and kills it after `HOST_SHUTDOWN_WAIT_MS`, which `QUIT_TEARDOWN_MS` already includes. Only a host that has ended counts as idle for `readRunningWork`; one that does not answer stays `unknown`, which the idle restart for an update reads as busy, since a host that is alive but held is a host mid-turn.
- **Crash**: main sees `child-process-gone` for the host's name and the port's close. An open turn is read back as interrupted from its records (the records already make this a read, not a recovery). The supervisor restarts the host within `HOST_RESTART_LIMIT`, and also kills a host that is alive but stops answering a heartbeat for tens of seconds, since its only timer today is the hello wait and a host stuck in a loop would leave the workspace dead behind responsive windows; windows reconnect rather than reload. `live.*` streams resubscribe cleanly because they start with a snapshot; `events.*` lose what fired in the gap, so each `events.*` consumer either tolerates a gap or gets a `live.*` mirror.
- **Processes the agent started**: the background process registry moves with the host and the shell keeps a process of its own, and so does whatever owns the process range, since a killed host does not reap re-parented descendants. Main keeps a list of the host's reported process trees, as it does for the bash worker today, so it can end them if the host dies.

## Order

Each stage ships on its own and keeps the old path working.

### A. Untangle, in one process

No process work and no behavior change. Main reaches the running workspace only through the interfaces above, implemented in process by direct calls.

1. Main stops opening the workspace's synced stores and chat records: apps, projects and chat reads go through the host interface.
2. The 14 config-only helpers take their values as arguments.
3. Synchronous calls in both directions become snapshots or `await`s, per the rule above. Closures become values or subscriptions.
4. An import guard, built as a ratchet: a test sorted every value main and `src/shared` import from the workspace package into pure or reaching, failed on a reaching value imported in a file not listed for it, on a new value not yet sorted, and on a listed file that no longer imported it, so the list only shrank. It also held the files that used the RPC context's `workspaceConfig` or `workspaceRef`. Stage A was done when both lists named only the in-process side of the interfaces, which stage B replaced with the port. Once the in-process path was deleted, a lint rule took its place: no file in Studio imports what would run the workspace in its own process, its actor, its machine, its routers or a client of them in process (`no-restricted-imports` in `apps/studio/.oxlintrc.json`). The startup check fails a build whose main loads the modules that run it, re-exports included (`bannedModules` in `apps/studio/scripts/check-startup-bundle.ts`).

5. The PATH that programs run with becomes a value the workspace package owns, and main's `process.env.PATH` stays as the app was launched with. Today main's environment carries it: `setupBinDirectory` puts the runtime `bin/` in front and the login shell's answer is written over it, and the workspace reads `process.env.PATH` in 11 files (the agent's shell and the PATH each bash worker message carries, local app servers, uv, ffmpeg, git, pnpm, the office install, the sign-in and step probes). That reaches every child of main, not only the programs the agent runs. The runtime `bin/node` is the app's own program and is `node` only beside `ELECTRON_RUN_AS_NODE` (`nodeExecEnv`), which is merged in at each spawn, so the folder reaches places the variable does not: a relaunched app inherits it, and a login shell started with it whose rc files run `node` starts the app. Three guards stop that from repeating (the PATH read leaves the folder out, a launch started from inside the read exits at entry, and the read starts only once the launch holds its lock), and they stay. The change:
   - One function in the workspace package answers "the PATH a program runs with": the runtime `bin/`, then the login shell's PATH, then the launch PATH. `startLoginShellPath` keeps starting at launch, in the background, since the first command waits on it, and stores its answer there in place of writing `process.env.PATH`. The saved copy and the fallback folders stand in as they do now.
   - `setupBinDirectory` still makes the links and no longer touches `process.env.PATH`.
   - The 11 readers call the function. A test fails on `process.env.PATH` read or written in the workspace package outside that module, so a reader that was missed cannot quietly lose the person's programs.
   - A test boots main and checks its `process.env.PATH` is the one it was launched with.
6. Main's own stores (device status, tab groups, bookmarks, drafts) get a place of their own, so `runningDevicesFolder()` and the quit's last writes stop reading the workspace config.

Most of the work is here, and all of it lands on `main` without a flag. It is also where the move gets cheap to reason about: once the guard passes, the boundary is a list of interfaces rather than 143 call sites.

### B. The actor in the host, windows connected to it

Built as one stage with C: main never forwards the renderer's workspace calls, since that relay would be built only to be deleted. Main always starts the host, and starts every window's preload with the argument that asks for its port to it (`workspacePortArguments` in `apps/studio/src/electron-main/lib/workspace-process-launch.ts`).

Main refuses the chats' records, the workspace's synced stores and its config from before it forks the host (`refuseChatRecordsHere`, `refuseHeldStoresHere`, `refuseWorkspaceConfigHere`), since a helper main imports could open them underneath; it keeps its own output folder and file checks for its drafts and its checks of places. It forks the host before the launch's upgrades, which run in the host, and grants each run its ports on the control port, each named for what it carries (`HostPortGrantSchema` in `packages/workspace/src/lib/workspace-host/protocol.ts`): the control port keeps the JSON-RPC `hello` envelope, and oRPC runs beside it, on ports of its own for the host's calls to main, main's calls to the workspace, each of the agent's shell processes, and each window (C below). Main sends each run all of its state first (`fullMainState`) and then each change through the inbox, and an answer of main's waits until the host has applied every change posted before it (`inbox-barrier.ts`), so the host's copy never trails what main just answered. The host starts the actor, serves the workspace router and the internal procedures, and calls main's services back: the browser, models, credentials and the hosted limiter, preferences, files and the Trash, the person's history, printing, telemetry and logs, the copier, through which the host's records and stores reach the workspace folder, the shell's process, apps, layout marks and scheduled chats.

Each fork of the host is a run with its own number. Main's calls reach whichever run has started (`hostClient`, `whenHostReady` in `lib/workspace-host-client.ts`); a call in flight when its run ends fails with `LinkClosedError` and is never made again, since calls are not idempotent, and each stream main follows (the tray's chat list, completion notifications, the Apps page, the browser's agent streams, record arrivals, scheduled runs) is opened again on the next run and read again whole (`lib/follow-host.ts`). The supervisor pings a started host every 5 s and kills one that leaves six pings unanswered (30 s), counting none while its inspector is open; a watchdog thread in the host takes the held thread's stack first, for the log and Help. A host that ends is started again after 1, 5 and then 15 s, up to three ends an hour. Each crash, `oom`, `abnormal-exit` or `unresponsive` end, and an end after which no run follows (a host that never started among them), puts a problem in Help with the host's last stderr lines, and once the supervisor stops starting it, no run links in a minute, or a start stalls, a notice says chats stopped working and offers a restart. Main reaps the process trees a run's shell reported once that run ends. The quit bounds each of its workspace calls by its stage's deadline, and the host ignores a stop of the app's process group, so the quit stops it stage by stage. The host logs its own stalls with the calls that ran during them, and the load line carries its memory, heap and event-loop delay. Scheduled chats run in the workspace, in its host, and main holds the power assertion while one is under way.

Measured on a development build, flag off against on in ABBA order: a 12 s hold of the workspace's thread held main, input and CDP for the rest of it with the flag off and left them answering in milliseconds with it on, while calls to the workspace waited in both; a crash of the host mid-turn kept the window without a reload, read the turn back as interrupted and had the next run answering in about 1.5 s; the eleven same-behavior scenarios (`packages/workspace/evals/same-behavior/`) read equal across the flag, and three of them passed on a real model either way; turn timings, launch to the first chat and quit were the same within noise; main used about 94 MB less and the whole app about 257 MB (15%) more.

Private chats reach main as the host's `internal.privateChats.live` stream, which answers none until the workspace keeps private chats and then streams `privateChatIds()` whole on each change. Main's reader is `apps/studio/src/electron-main/lib/private-chats-from-host.ts`: `followPrivateChats` follows the stream through each run, `isPrivateChat` answers private for every chat until the current run's first snapshot and again once the run ends, and `onPrivateChatsForgotten` hands the private windows the chats a run that ended took with it. Main's checks read it: the tabless pages' session (`stores/workspace/tabless-pages.ts`), the agent's tab asks (`windows/agent-tab-asks.ts`), which window a chat opens in (`windows/app-window.ts`) and revealing a chat (`windows/reveal-chat.ts`). Two more read the same snapshots: the quit's question and the idle restart, which count the private chats there are now (no snapshot counts as some), and problem reports (`lib/problem-reports.ts`), which strip every private chat id seen this launch across runs, the ids a crashed run took with it included. The quit's `endingPrivateSession` stage (`lib/quit-machine.ts`) becomes a host call deleting the private chats, with its own deadline. `sweepPrivateSession` stays in main and runs once at launch, before the host forks, since it reads only folders.

### C. The renderer's own port (parent step 6)

Built with B. The protocol plan's sync positions were not needed for it: a window reconnects by calling each of its streams again on the next run's port, and each `live.*` stream reads whole before its first change, so a window never applies a change from the run before.

Main makes a `MessageChannelMain` per window per host run (`lib/window-host-ports.ts`), sends one end to the host and the other to the page's own frame with the nonce its preload gave the page, which the page checks; a preload asks for one when started with `WORKSPACE_PORT_ARGUMENT`, as every window's is. The renderer's client sends `workspace.*` over that port (`client/rpc/host-link.ts`) and types its calls against main's router with the workspace's beside it (`WindowRouter`). A call made before a port arrives waits for one until main sends a port or says no run follows (`workspace-stopped`), which fails it and every call after. A host restart sends a new port rather than reloading the window: a call in flight on the old one fails, and a stream is called again on the new one. The host serves each window port with its own interceptors (stall tracking, breadcrumbs, payload metering, error capture), and the window it speaks for is the one main granted, never one a call names.

### D. No flag, then delete (parent step 7)

The flag and the in-process path are deleted without a release between: main always runs the workspace in its host process, and dogfooding happens as a beta.

Scheduled Chats loses its flag with it. The `schedule` command and the scheduler run on every computer, and the system prompt never says that nothing of the agent's runs later, since `SCHEDULED_CHATS_LINE` says what does. The menu bar or tray icon, keeping running with the windows gone, and opening at login apply only while the workspace has a scheduled chat, paused ones included (`mayRunInBackground` in `tray/keeps-running.ts`, from the host's word on whether it has one, kept so a launch knows before it reads the chats). Keep running and Open at login in Settings › Background are their controls and always show. When the last scheduled chat goes with no window up, the icon stays until a window comes up, since it is then the only way back to the app and to its Quit, and the app stops opening at login.

Also built in this stage:

- **The browser work main did for the agent.** Page captures are encoded and PDF pages rasterized in the host; main sends pixels. Screencast frames are still encoded in main (open questions).
- **The config the actor runs on.** The process that runs the workspace builds its config once (`workspaceConfigOf`), publishes it and starts the actor on that same object, so in the host `getWorkspaceConfig()`, the actor's context and every route's context are one object, and the workspace machine never publishes one. The model gateway is passed beside the config, not in it. The getter itself stays: ending it touches about 430 files ([the plan for it](#the-workspace-config-after-the-split)), and no AsyncLocalStorage store carries config, so that half had nothing to remove.
- **A host that ends.** A tool, a reply or a task a host crash cut off reads as interrupted when chats restarted, a stop reason of its own (`restarted`), not the quit's; a scheduled run it cut off is taken up by the next run. Windows are told at once when no run will follow, the launch's upgrades run again when the host ends under them, the quit starts no run once it has begun, a wait the Mac slept through is waited again, and an answer of main's that errors waits behind the inbox like any other. The chat index's version (`INDEX_VERSION`) moved to 33 with it, since a build from before reads a task a host crash cut off as the app closing and keeps the chat's digest without `restartedOn`, and the row's value cannot always tell its line apart from a real app close: a build from before and one from after on one computer each rebuild the index from the records when they find the other's.
- **What main imports.** The barrel loads none of the actor, machines, routers or shell, a lint rule and the startup check hold that, and main takes the contract's types from the protocol entry.

Measured on a development build on an Apple silicon Mac, the last commit with the flag, run with it off, against the code without it, in ABBA order: a 12 s hold of the workspace's thread froze main for 11 to 12 s every run before and never after, with input answering in 0 to 2 ms; a host crash mid-turn kept the window, read the turn back as interrupted and had the next run up in about 1.6 s; the eleven same-behavior scenarios read equal on each build and across them once four known differences are masked; turn timings, launch to the first chat and quit were the same within noise; main used 109 MB less, the host 345 MB, and the whole app 233 MB (14%) more. A browser-heavy turn stalled main once per turn for a median 479 ms before, during the full-page screenshot, and not at all after, while the turn took 370 ms longer. A scheduled run started on time with every window closed on both. On a 2018 Intel MacBook, the last commit with the flag run with it off against the code without it, the windows waited about 770 ms longer at launch, for the host, and the first turn was 40 to 50 ms slower, while quit was within 30 ms; a 20 s hold no longer froze main, the main-thread stall of 225 to 290 ms one scenario showed every run with the agent in main was gone, and main's stall time in a browser-heavy turn fell from a median 2.2 s to 1.2 s, its full-page screenshot stall gone and its 600 ms stalls during `open` and `snapshot` left in both. A packaged Mac build started the host from `app.asar`, loaded the Mac module, read a folder granted outside the workspace with every process the app's own to macOS's privacy checks (no `disclaim`), had a crashed host's next run answer 1.3 s after the kill, and quit with every child gone. `launch-ab.mjs`, which runs each build's `out` folder with its checkout's Electron, put first paint about 40 ms later and `restoreAppWindows` about 180 ms later than with the agent in main. On Windows the host, the shell, web fetch, a crash's recovery and the quit passed, and a restarted host answered in 0.54 to 0.57 s (four restarts), against 6 s before.

Still to do:

- Measure a packaged build's memory and code signing, and run the stack sampler with the inspect fuse off.
- Run the same-behavior check's quit mid-turn on Windows, and the checks there with Defender scanning the host.
- Measure launch and quit on the Intel Mac again, and find its slower first turn.
- Read the host's event-loop delay under load, the seven-chat case, and input from the system's event queue during a hold, which the measurement sent through CDP.
- Choose the copy a host crash shows: the interrupted tool and reply, "Chats stopped working" and its body, and the crash's problem titles.
- Build what the measurement leaves wanting of the tooling deferred from B: the seven-chat fixtures and main serving screencast frames, each only once a number asks for it. The host's heap is capped at 2 GB (`HOST_HEAP_LIMIT_MB`), its inspector opens in a development run with `studio-drive boot --inspect-host <port>`, and its log lines are under the `workspaceHost` scope.

Deleted with the flag: the in-process path (main's start and stop of the workspace in its own process, its in-process clients of the host and of main, and the workspace router mounted on main's own) and the `INSTRUMENT_BASH_WORKER=0` switch. The workspace package's tests, evals and headless same-behavior check still run the workspace in plain Node, over ports or a test-only harness main never imports.

What crosses is listed in one file, `protocol.ts` (`packages/workspace/src/lib/workspace-host/`): the control messages and the host's start, main's state, every row main serves with why it lives in main (`WHY_IN_MAIN`), every function of the workspace config sorted once (`CROSSINGS`), the inbox messages with their rules, the host's streams and the errors that cross. How they cross is in `crossing.ts`, the map is [workspace-host.md](../architecture/workspace-host.md), and [workspace-host-wire.md](../architecture/workspace-host-wire.md) lists every procedure on every port, generated from the routers. The wire protocol has a version, and `hello` refuses a host of another build than main's own, which only relaunching the app answers.

The barrel main imports from, `@instrument-org/workspace/electron`, re-exports only what main uses, from modules that load none of the workspace's actor, machines, routers or shell; main takes the contract's types from `@instrument-org/workspace/workspace-host-protocol`. `startup-imports.test.ts` checks main's source against `MAIN_STARTUP_BANS` (`apps/studio/scripts/check-startup-bundle.ts`), just-bash included. Still to do with the barrel: split it into the pure helpers' own entries in the package's `exports`, so main can import nothing else from the package and the `exports` map is the boundary. The packages stay source-imported and unversioned, since they ship together in one app.

### The workspace config after the split

`WorkspaceConfig` (`packages/workspace/src/types.ts`) is one object the workspace reads through `getWorkspaceConfig()`: 390 reads in 188 of the package's own files, and 17 `hasWorkspaceConfig()` branches in 16. The host builds it once from what main serves and its start values and starts the actor on it (`startInHost`, `startWorkspaceActor`); evals and scripts start the actor through the same `startWorkspaceActor`. What it holds, and who owns each part once the split is finished:

| Part | What | Owner after the split |
| --- | --- | --- |
| Start values (`StartValues`) | The workspace's folders, the machine folder, the programs the workspace runs, the device's id, the app's version, the sandbox switch | Main decides them once per run and hands them over at the start; the host keeps them as a plain, read-only value of its own (the host's places), passed to what reads them |
| Derived places | The chats folder (local records where a copier runs), the legacy tasks folder, the paths parsed | The host, computed from the start values (`workspaceConfigOf`) |
| Main's rows (`MAIN_ROWS.config`, 12 groups) | The browser, credentials, drafts, files, the hosted limiter, models, person data, preferences, printing, the tab host, telemetry, the Trash | Main, as service interfaces in `MainServices`; the host holds a client of them and nothing of the config |
| Main's state (`mirror` rows) | Provider connections, model caches and routes, preferences and flags, the browser's guests | Main; the host reads its copy (`MainState`) directly, not through the config |
| The reporter (`captureException`) | Every error the workspace reports, 109 of the getter's reads | The host's process, installed once at its composition root with the call breadcrumbs, crossing to main as a notice |
| Host state (`programsWithoutSandbox`) | Whether the person let programs run outside the sandbox | The host, as a value of the sandbox's own |

The order, each step landing alone with behavior unchanged:

1. Main serves only services (about 70 files): the 12 row groups move from `MAIN_ROWS.config` into `MainServices`, the host adapters take a `MainClient`, main's `*Input()` builders and `serveConfigAsMain` go, `HOST_PROTOCOL_VERSION` goes to 3, and the wire reference is regenerated.
2. The reporter (53 files, 109 calls): `lib/` calls `report(error, context)` from a reporter the host installs at its root; the config keeps the field only for what crosses.
3. Plain values by subsystem, biggest first (`chat/` 41 files, top-level `lib/` 57, `apps/` 17, `shell-commands/` 14, `capabilities/` 13): each subsystem takes the places it reads from an object its entry point is handed, starting where one already reaches it (a route's `context.workspaceConfig`, the session machine's context, the tool factories' options). The instructions and permissions routes take their config from the call; `computer.places`, which a window can ask for before the start, waits for step 4.
4. The `hasWorkspaceConfig()` branches: each becomes an answer its caller gives, the bash worker getting functions of its own and a test passing what it needs.
5. The bash worker's config as a parameter: `entry.ts` hands the worker's subset to the command it runs instead of installing it.
6. Tests off the global (about 170 files): `src/test/setup.ts`'s config becomes a per-test fixture, folder by folder.
7. Delete `getWorkspaceConfig`, `hasWorkspaceConfig`, `setWorkspaceConfig` and `refuseWorkspaceConfigHere`.

Steps 2 to 7 together are about 430 files, most of them mechanical. Each is past what one change should carry beside other work in the package, so each lands on its own once the package is quiet.

## The protections main has grown

Each was added because one stall froze the window. After the move a stall costs a slow workspace instead, but the host is one thread for every chat in it, so the verdict is about that thread.

| Protection | Verdict | Why |
| --- | --- | --- |
| The shell's own process (`bash-worker.ts`) | Keep, forked by main | Only main can fork a utility process, so main starts it and hands the host a port to it. The port carries what the shell asks of the process running the turn (`MAIN_THREAD_COMMANDS`, virtualenvs, skill environments), and main keeps the fork, the restart and the list of process trees. It keeps a long walk off the thread every chat's stream shares, and running out of memory in the shell ends the shell's process and not the host with every open turn. |
| `du` worker, html-to-markdown worker, program runner | Keep | Same reason; they are cheap and already isolated. |
| Traversal budgets (300,000; 20,000 over the home folder) | Keep | They bound one call's cost to the host thread and to the agent's time. |
| 256 MiB output ceiling | Keep, revisit the number | A huge string still stalls the host and every chat in it. Lowering it is a separate decision about what work needs the headroom. |
| ripgrep's 8 MB cap, edit_file's budget, read_file's chunking, the held body, decode once, image limits, JPEG screenshots | Keep | These bound model requests and memory, not just main's thread. |
| Async access to the workspace folder | Keep | A synchronous read of an evicted file blocks the host and every chat in it. |
| Thread pool size | Keep | Each process sizes its own; the sum stays under the cap. |
| File watchers | A worker thread of their own in each process | On macOS `FSWatcher.close()` waits for the system's file events service, so a close while files change fast holds the thread that calls it: 30 closes under churn held it 36 seconds in one probe, the worst 6.4 seconds. Moving the workspace's watchers (memory, skills, project folders, record arrivals, synced stores, Files folders) into the host would only change whom a slow close holds, every chat instead of every window, and main keeps its own (drafts, its synced stores, the Local Network rules). So main and the host each open theirs in a watcher worker ([`watcher-worker/client.ts`](../../packages/workspace/src/lib/watcher-worker/client.ts)), and the calling thread only posts the close. The copier keeps its watches on its own thread: it closes them only as it exits. |
| Freeze watchdog, stall monitor, event-loop delay sampling | Keep in main, add a copy in the host | Main's copy now watches the window; the host's copy is the only way to see a held workspace. |
| The load line in logs | Split by process | Memory and event-loop delay per process, so a report says which one was held. |
| `process-holds` | Simplify | Fewer reasons main is held once the workspace is gone. |
| Records thread guard (`chatRecords()` refuses off the main thread) | Keep, and add the import guard | It still keeps the host's worker threads from opening records, but the host's main thread passes it, and so does main, so it cannot catch main opening them too. |
| `INSTRUMENT_BASH_WORKER=0` | Deleted at stage D | The in-process path it fell back to is gone. |

## Measuring it

Every comparison of stages B and C ran the same build twice with the Workspace Process flag toggled, in ABBA order (off, on, on, off), so drift in the machine cancels out. With the flag gone, a comparison is of two commits, each timed in rounds of its own. Counts beat timings where both exist: frames dropped, pastes lost, stalls over 100 ms.

| Scenario | What to read |
| --- | --- |
| A broad search in one chat while another streams | Main's event-loop delay and the window's frame times (should drop to idle); the streaming chat's part gaps (should not change: same host thread) |
| Seven chats with long histories streaming at once | Main and host event-loop delay, memory of each |
| A large web_fetch | Main delay (already off main through the html worker; a control) |
| Composer key to frame | Key-to-paint from outside the page; dictated pastes lost |
| Stop | Time from Stop to the turn's end, both paths |
| Startup | Cold and warm launch to first chat paint, with `launch-ab.mjs` |
| Memory | Idle and under load, main plus host against main alone |
| Quit | Time to exit with a turn running and with background processes |
| Host crash | Recovery time, the open turn's state, windows still usable |
| Host held on purpose | A test seam that blocks the host thread for ten seconds: windows, menus and quit must stay responsive |

A development build answers most of these. A preview build is needed for what only a packaged, signed app shows: folder access without `disclaim`, the asar and code signing, Windows Defender scanning the host, the host's name in Activity Monitor, the stack sampler with the inspect fuse off, and absolute numbers.

Tooling built with stage B: the host's watchdog and stall monitor, the host's memory and event-loop delay in the load line, the hold and crash seams (`debug.host.hold`, `debug.host.crash`, development and preview builds only), the same-behavior runner, comparing rounds of one build, and `launch-ab.mjs` taking a Labs flag per side. The rest of the tooling waits in stage D.

## Open questions

- Whether screencast frames cross as pixels for the picture worker to encode, as a viewport capture does, given the trade above.

## Related

- [Move the agent turn off the main thread](agent-turn-off-the-main-thread.md): the direction, the survey, steps 1 to 4.
- [The workspace as a host every client attaches to](workspace-host-and-protocol.md): the protocol and command line this transport later carries.
- [The agent's filesystem work stalls the window](../findings/agent-filesystem-work-stalls-the-window.md): the measured problem.
- [Quit teardown can livelock](../findings/quit-teardown-can-livelock-the-app.md): the teardown constraint.
- [Async access to the synced workspace folder](async-workspace-file-access.md): keeps synchronous reads from blocking the host.
