# Run the workspace in its host process

Status: open. Stage A is built except for three parts, and stages B to D are planned. What remains of A: the synchronous config reads sorted as snapshots, which nothing posts to the host yet (`MainState` has no fields); main's read of the agent's downloads folder inside `will-download` (`browser-view/downloads.ts`); and `openTabGuest` (`stores/workspace/tab-guests.ts`), which still sends to the actor directly, since a call through the host client lost a race against the agent's restore of the tab. This is step 5 of [moving the agent turn off the main thread](agent-turn-off-the-main-thread.md), the step that moves the workspace actor into the utility process step 3 built, plus what steps 6 and 7 need from it. That plan owns the direction and the survey; this one owns the build: what crosses the boundary, in what order, what happens to the protections main has grown, and how the move is measured before it becomes the default.

## Why

Main runs the whole workspace: the actor, every tool, the records and `workspace.db`, the model stream, the workspace server with the CDP bridge and the mounted ai-gateway. Any synchronous stall in that code freezes every window, and a runaway one (a turn whose memory grows without bound, a parse that never yields) takes the app down with it. Every comparable app surveyed runs its agent outside the Electron main process. After the move, the same stall makes one workspace slow while the windows, menus, dictation pastes and quit stay responsive, and a runaway host can be killed and restarted without the app.

## What the move does not change

The host is still one JavaScript thread serving every chat in its workspace. A synchronous walk in one chat's turn still delays every other chat's stream, Stop and record writes in that workspace. So the move protects the window, not one chat from another, and almost every protection below stays.

## The boundary, measured

`apps/studio/src/electron-main/workspace-boundary.json` is the count, kept exact by its test: every value main imports from the workspace package, sorted as pure (either process can import it) or reaching the running workspace, with the files that import each. Reaching values become calls to the host or move into it (actor start and teardown in `create-workspace-actor.ts`, the boot migrations in `upgrade-workspace.ts` but `settleDrafts`, which stays since main owns drafts); about 14 of them only read config main itself supplied and become pure once the values are arguments.

`src/shared` and the preload import only pure values: types, schemas, constants and helpers that read nothing of the running workspace. The guard holds `src/shared` to that too.

Main also reaches the running workspace without importing a symbol: nine in-process `call(workspaceRouter.*)` sites, the actor ref (`workspaceRef.send` in `stores/workspace/tab-guests.ts`, `stopAgentsForQuit(actor)`, `attachChats(actor)`), and Studio routes that read main's own callbacks back out of `context.workspaceConfig` (`rpc/routes/gateway.ts`, `apps.ts`, `debug.ts`).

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

Closures passed as arguments (`notePersonUsedTab(targetId, () => keptOpenerOfTab(...))`, `openTabGuest`'s `register`, `registerInstalledApps(findInstalledMacApps)`, `startRecordArrivals({ onError })`, the browser `subscribeEvents` and `onTargetDestroyed` listeners) become values or event subscriptions. `windowCamera.capture` returns a `masked(mask) => Buffer` function, which becomes a second call carrying the mask. The `hostedLimiter` is shared with main's other hosted calls, so acquire and release become a two-step call that carries the abort signal. A call can come back into the host on its way out (`disconnectApp` calls `appChanged`), so neither side may hold a lock across a call.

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

CDP results (screenshots, accessibility trees) and screencast frames cross the port once the workspace server moves, as do printed PDFs, page pictures, app icons, the activity CSV and feedback pictures. Posting the buffers as they are makes that a copy, not an encode. If screencast frames show up in measurement, the alternative is main serving the CDP WebSocket itself so only the address crosses; do not build it ahead of a number.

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
4. An import guard, built as a ratchet: `apps/studio/src/electron-main/workspace-boundary.test.ts` sorts every value main and `src/shared` import from the workspace package into pure or reaching (`workspace-boundary.json`), fails on a reaching value imported in a file not listed for it, on a new value not yet sorted, and on a listed file that no longer imports it, so the list only shrinks. It also holds the files that use the RPC context's `workspaceConfig` or `workspaceRef`. Stage A is done when both lists name only the in-process side of the interfaces, which stage B replaces with the port: `lib/workspace-host-client.ts`, `lib/start-workspace.ts` (its `startRun(hostContext())`), `lib/workspace-run.ts`, `rpc/context.ts`, `rpc/initialize.ts` and `rpc/routes/index.ts`.

5. The PATH that programs run with becomes a value the workspace package owns, and main's `process.env.PATH` stays as the app was launched with. Today main's environment carries it: `setupBinDirectory` puts the runtime `bin/` in front and the login shell's answer is written over it, and the workspace reads `process.env.PATH` in 11 files (the agent's shell and the PATH each bash worker message carries, local app servers, uv, ffmpeg, git, pnpm, the office install, the sign-in and step probes). That reaches every child of main, not only the programs the agent runs. The runtime `bin/node` is the app's own program and is `node` only beside `ELECTRON_RUN_AS_NODE` (`nodeExecEnv`), which is merged in at each spawn, so the folder reaches places the variable does not: a relaunched app inherits it, and a login shell started with it whose rc files run `node` starts the app. Three guards stop that from repeating (the PATH read leaves the folder out, a launch started from inside the read exits at entry, and the read starts only once the launch holds its lock), and they stay. The change:
   - One function in the workspace package answers "the PATH a program runs with": the runtime `bin/`, then the login shell's PATH, then the launch PATH. `startLoginShellPath` keeps starting at launch, in the background, since the first command waits on it, and stores its answer there in place of writing `process.env.PATH`. The saved copy and the fallback folders stand in as they do now.
   - `setupBinDirectory` still makes the links and no longer touches `process.env.PATH`.
   - The 11 readers call the function. A test fails on `process.env.PATH` read or written in the workspace package outside that module, so a reader that was missed cannot quietly lose the person's programs.
   - A test boots main and checks its `process.env.PATH` is the one it was launched with.
6. Main's own stores (device status, tab groups, bookmarks, drafts) get a place of their own, so `runningDevicesFolder()` and the quit's last writes stop reading the workspace config.

Most of the work is here, and all of it lands on `main` without a flag. It is also where the move gets cheap to reason about: once the guard passes, the boundary is a list of interfaces rather than 143 call sites.

### B. The actor in the host, windows connected to it

Behind the Developer flag Workspace Process, built as one stage with C: main never forwards the renderer's workspace calls, since that relay would be built only to be deleted. With the flag on, the host starts the actor, serves the workspace router and the internal procedures over the port, calls main's services back, and each window reaches the host over a port of its own (C below). A host restart starts a new run with its own number, and a client's hello carries a full snapshot, so a reconnecting window or tray never applies a change from the run before. Quit drain, crash restart, the heartbeat and host log forwarding are built here, since the flag is unusable without them. With the flag on, main switches chat records and the host's synced stores off at runtime, as the shell's process does with `keepRecordsOnMain`, since the import guard cannot see a pure-sorted helper that opens them underneath.

Private chats reach main as the host's `internal.privateChats.live` stream, which answers none until the workspace keeps private chats and then streams `privateChatIds()` whole on each change. Main's reader is `apps/studio/src/electron-main/lib/private-chats-from-host.ts`: `followPrivateChats` follows the stream through each run, `isPrivateChat` answers private for every chat until the current run's first snapshot and again once the run ends, and `onPrivateChatsForgotten` hands the private windows the chats a run that ended took with it. With the flag on, main's checks switch to it: the tabless pages' session (`stores/workspace/tabless-pages.ts`), the agent's tab asks (`windows/agent-tab-asks.ts`), which window a chat opens in (`windows/app-window.ts`) and revealing a chat (`windows/reveal-chat.ts`). Two more read the same snapshots: the quit's question and the idle restart, which count the private chats there are now (no snapshot counts as some), and problem reports (`lib/problem-reports.ts`), which strip every private chat id seen this launch across runs, the ids a crashed run took with it included. The quit's `endingPrivateSession` stage (`lib/quit-machine.ts`) becomes a host call deleting the private chats, with its own deadline. `sweepPrivateSession` stays in main and runs once at launch, before the host forks, since it reads only folders.

### C. The renderer's own port (parent step 6)

Built with B, behind the same flag. The protocol plan's first step (its envelope and sync positions) lands before this stage and after stage A. Stage A and B's transport touch main's call sites, the config and the supervisor, which the protocol does not, so their order against it does not matter; reconnecting does, since sync positions replace the gap handling `events.*` would otherwise need, which would be built twice.

Main makes a `MessageChannelMain` per window per host run, sends one end to the host and the other through the preload to the page with a nonce. The renderer's client gets a second link for `workspace.*`; types do not change, since the client already types against the merged router. Calls made before the port arrives queue instead of hitting the not-started stand-ins. A host restart reconnects the port rather than reloading the window. The host runs its own handler with its own interceptors (stall tracking, breadcrumbs, error capture, payload metering).

### D. Default on, then delete (parent step 7)

Flip the flag's default after measurement clears it on a preview build, ship a release with the old path still there, then delete the in-process path, the `INSTRUMENT_BASH_WORKER=0` switch, and the "main thread" comments that no longer describe where code runs.

With the in-process path gone, `@instrument-org/workspace/electron`, the one barrel main imports everything from today, splits into the host's contract (the routers' and main's service types, and the call that starts a host) and the pure helpers, each its own entry in the package's `exports`. Main can then import nothing else from the package, so the `exports` map is the boundary and the guard's lists go away. The wire protocol gets a version, as the protocol plan describes, since the host and its clients are then separate processes that a later build could run at different versions; the packages stay source-imported and unversioned, since they ship together in one app.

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
| Freeze watchdog, stall monitor, event-loop delay sampling | Keep in main, add a copy in the host | Main's copy now watches the window; the host's copy is the only way to see a held workspace. |
| The load line in logs | Split by process | Memory and event-loop delay per process, so a report says which one was held. |
| `process-holds` | Simplify | Fewer reasons main is held once the workspace is gone. |
| Records thread guard (`chatRecords()` refuses off the main thread) | Keep, and add the import guard | It still keeps the host's worker threads from opening records, but the host's main thread passes it, and so does main, so it cannot catch main opening them too. |
| `INSTRUMENT_BASH_WORKER=0` | Delete at stage D | The in-process path it falls back to goes away. |

## Measuring it

Every comparison runs the same build twice with the Workspace Process flag toggled, in ABBA order (off, on, on, off), so drift in the machine cancels out. Counts beat timings where both exist: frames dropped, pastes lost, stalls over 100 ms.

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

Tooling to build alongside stage B: the host's watchdog and stall monitor, host memory in the load line, `studio-drive --inspect-host` to attach a debugger to the host, the hold and crash seam above (development builds only), fixture workspaces for the seven-chat case, `launch-ab.mjs` taking the flag, a host entry in `check-startup-bundle.ts`, and a log reader that splits main and host lines.

## Open questions

- How oRPC shares the port with the host's existing JSON-RPC envelope (the supervisor drops anything else on it): inside the envelope or beside it behind a discriminator. Decided in stage B, in step with the protocol plan.
- Whether CDP screencast frames cost enough across the port to move the CDP WebSocket into main.
- Whether file watchers get a worker of their own in each process. On macOS `FSWatcher.close()` waits for the system's file events service, so a close while files are changing fast holds the thread that calls it: 30 closes under churn held it 36 seconds in a probe, the worst 6.4 seconds, and the same closes from a worker held it 5 ms at most. The move takes the watchers of memory, skills, project folders, record arrivals and the workspace's synced stores into the host, where a slow close holds every chat in it. Main keeps those of drafts and its own synced stores (bookmarks, guides, onboarding), where one still holds the windows. So the move changes who a slow close holds and does not remove it.
- Whether the host's heap gets its own `--max-old-space-size`, so a runaway is killed at a number rather than at the system's limit.

## Related

- [Move the agent turn off the main thread](agent-turn-off-the-main-thread.md): the direction, the survey, steps 1 to 4.
- [The workspace as a host every client attaches to](workspace-host-and-protocol.md): the protocol and command line this transport later carries.
- [The agent's filesystem work stalls the window](../findings/agent-filesystem-work-stalls-the-window.md): the measured problem.
- [Quit teardown can livelock](../findings/quit-teardown-can-livelock-the-app.md): the teardown constraint.
- [Async access to the synced workspace folder](async-workspace-file-access.md): keeps synchronous reads from blocking the host.
