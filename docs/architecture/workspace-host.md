# The workspace's host process

The workspace (its live sessions, every chat and tool, the records and `workspace.db`, the workspace server with the CDP bridge, and the model gateway every model call reaches in process) runs in its own process, the host: an Electron utility process main forks, one per app. Main keeps what only it can have or what the app keeps whatever the host does: the windows, the in-app browser, the app's stores, the credentials and the person's history. Main loads none of the code that runs the workspace (`no-restricted-imports` in `apps/studio/.oxlintrc.json`, and `MAIN_STARTUP_BANS` in `apps/studio/scripts/check-startup-bundle.ts`, which the startup check holds main's build to and `startup-imports.test.ts` main's source). Nor does its startup load the AI SDK or the MCP SDK, which the same bans hold: main loads the AI SDK only to list the Vercel gateway's models, with `import()` where it does, and keeps only the SDK's error classes (`@ai-sdk/provider`), which the activity log reads a provider's refusal with.

Three files say what crosses between them:

- [`protocol.ts`](../../packages/workspace/src/lib/workspace-host/protocol.ts): every message, row, inbox message, state part and error that crosses, and why each row lives in main. It imports only zod and types, so every process can read it.
- [`crossing.ts`](../../packages/workspace/src/lib/workspace-host/crossing.ts): how they cross: main's rows served and the host's stand-ins for them, the notice lane, and the order the host applies main's inbox in.
- [workspace-host-wire.md](workspace-host-wire.md): every procedure on every port, generated from the two and the routers.

[The plan](../plans/workspace-in-its-host-process.md) holds why the move was made, how it was measured, and what is left.

## Processes and ports

Main forks the host ([`workspace-host.ts`](../../apps/studio/src/electron-main/lib/workspace-host.ts)) with its start (`HostStart`) as its one argument, and grants it ports over the utility process's parent port, each named for what it carries (`HostPortGrantSchema`). Each fork is a run, numbered from 1, and gets ports of its own.

| Port | Between | Carries |
| --- | --- | --- |
| `control` | main and the host | JSON-RPC 2.0: `hello`, `ping`, `start`, `shutdown`. The first call is `hello`, with the nonce the grant carried. |
| `main` | the host calls main | Main's services (`MainServices`, each function's row in `MAIN_ROWS`), and the notice lane. |
| `host` | main calls the host | What only main may ask (`internal.*`, the inbox among it), and everything a window may (`workspace.*`). |
| `shell` | the host and one shell process | The agent's shell, a utility process main forks for the host (`startShellForHost`), in the shell's own protocol (`bash-worker/protocol.ts`). |
| `window` | one window calls the host | `workspace.*` alone, for the window main named by its `webContents` id when it granted the port ([`window-host-ports.ts`](../../apps/studio/src/electron-main/lib/window-host-ports.ts)). |

Every oRPC port posts structured clones: bytes cross as themselves, a stream as one message per item, and an error as the class it was where `CROSSING_ERROR_NAMES` names it ([`wire-error.ts`](../../packages/workspace/src/lib/workspace-host/wire-error.ts)). A call in flight when its port closes fails with `LinkClosedError`.

## Startup

1. Main readies itself before the fork: it refuses the chats' records, the workspace's synced stores and its config from then on (`prepareMainForHostProcess` in [`workspace-host-process.ts`](../../apps/studio/src/electron-main/lib/workspace-host-process.ts)).
2. Main forks the host before the launch's upgrades of the workspace folder, whose boot migrations run in the host, in the order `upgradeWorkspace` gives ([`upgrade-workspace.ts`](../../packages/workspace/src/lib/launch/upgrade-workspace.ts)).
3. The host answers `hello` with its build and protocol version. A host of another build than main's own refuses, as when an update replaced the app's files under the running app, and the supervisor starts no other run.
4. Main grants the run its `main` and `host` ports, serves it its services, made for that run's link (`mainServices` in [`main-services/`](../../apps/studio/src/electron-main/lib/main-services/index.ts)), and posts its first inbox batch (`bindHostRun` in [`workspace-host-client.ts`](../../apps/studio/src/electron-main/lib/workspace-host-client.ts)): all of main's state (`mainState`), then what main tells each run again (`INBOX`'s `again`), then what waited for a run.
5. Main calls `start` on the control port, the first run once the launch's upgrades are done, a later one at once, told first the chats main keeps out of the list. The host installs its reporter, through which every error the workspace reports (`report` in [`reporter.ts`](../../packages/workspace/src/lib/reporter.ts)) goes to main as a notice of the telemetry service, with the host's last calls as its breadcrumbs. It builds the workspace config of main's services, through its client of them (`MainClient`), and the start values, publishes it as the one `getWorkspaceConfig()` reads, and starts the workspace on that same object (`startInHost` in [`boot.ts`](../../packages/workspace/src/lib/workspace-host/boot.ts)).
6. Main notes the run started: its calls reach it from then (`hostClient`), the guests main's browser has up are told to it (`registerTabGuests`), and each window gets a port to it.

The launch puts its windows up while this goes on (`bootstrapPrimaryInstance` in [`index.ts`](../../apps/studio/src/electron-main/index.ts)). No window reads the workspace before the launch's upgrades are done: main serves the windows' routes once the workspace's start in main is done, a window's changes to the drafts and bookmarks wait for it, kept in the machine folder until those open, so a quit during the upgrades leaves them to the next launch ([drafts.md](drafts.md#one-writer-ops-in-snapshots-out)), and a call through `hostClient` made once main forked the host waits for the first run, however long it takes to start, or fails once no run follows. A start retried after it failed (setup's folder step) runs only what it left undone, and forks a host afresh only where the last one stopped for good (`createWorkspaceActor`).

A run that does not answer `hello` in a minute, or `start` in 2 minutes, is killed. The wait for `hello` is a slow computer's load of the host's script, which Defender on Windows can stretch well past the few seconds it usually takes, since a killed run starts the next one's load over. Where no run links in 2 minutes, main gives up on the host, and Help says Instrument needs to restart.

## Main's state and the inbox

The workspace reads some of main's state synchronously: the connections main signs in to (Instrument's, with the sign-in's token, and Claude Code's accounts) and the accounts signed out, preferences and flags, which chat drives which tab, the browser's guests. The host keeps a copy (`MainState`): main sends each run all of it first and then each change (`mainStateChanged`), and the config the host runs on answers those reads from the copy (`mirror` in `CROSSINGS`).

Main's time zone goes the same way. Chromium follows a change of the system's zone in main and not in a utility process, so main reads its zone again as the computer wakes, as a window comes to the front and once a minute, and the host, told a zone other than its own, reads its zone again by setting `TZ` and deleting it (`followTimeZone` in [`time-zone.ts`](../../packages/workspace/src/lib/workspace-host/main-state/time-zone.ts)). Each shell command carries the host's zone to the shell's process, which takes it the same way, so the shell's `TZ` and the programs it starts follow too.

What main tells the host one way goes through the inbox, through `postToHost` in [`tell-host.ts`](../../apps/studio/src/electron-main/lib/tell-host.ts), which waits for nothing (what main asks the host is in `workspace-host-client.ts`): the messages told in one tick go as one batch, numbered from 1 in each run, and the host applies them in that order, each after the one before has finished. Each message's rule is in `INBOX`: whether one told before the workspace started is dropped or waits, and how a later run hears of it.

**The barrier.** Main stamps every answer it gives the host, and every item of a stream, with the last batch it had posted that run (`stampInboxSeq` in [`inbox-barrier.ts`](../../packages/workspace/src/lib/workspace-host/inbox-barrier.ts)), and the host holds the answer until it has applied that batch (`awaitInboxSeq`). So a read of the host's copy right after a call sees what main changed before answering. A call main makes has no such stamp. The ones that must read what main changed just before them, the default model's (`internal.models`), which main makes after the Instrument sign-in changes, start in the host by asking main for its connections (`models.mainConnections`): the host takes the answer into its copy, and the answer's stamp brings the rest of the copy as far.

**The notice lane** is the other direction: a function the workspace calls and does not wait on (`notice` in `MAIN_ROWS`) goes to main in batches, in the order it was called, and main applies each batch before the next is posted.

## Who may wait on whom

The host may ask main at any time. Main never waits on the host while it answers it: the host is waiting on that answer, so a slow host would hold up both. What the host asks for is answered from what main has, and a value main needs from the host is told to it, or goes with the call. So main's side of the host is two files: [`tell-host.ts`](../../apps/studio/src/electron-main/lib/tell-host.ts) waits for nothing, and [`workspace-host-client.ts`](../../apps/studio/src/electron-main/lib/workspace-host-client.ts) asks.

[`host-loops.test.ts`](../../apps/studio/scripts/host-loops.test.ts) walks the imports of the code that serves the host, `import()` included, and fails with the path where it reaches the file that asks. `HOST_LOOP_EXCEPTIONS` ([`host-loops.ts`](../../apps/studio/src/electron-main/lib/host-loops.ts)) names each file that may, why, and what ends it; one nothing reaches any more fails too. An exception that stays is not a circle: most are a file that shares something the host is served with something it is not. The test does not see a function handed in from elsewhere, nor main waiting on what the host does after a message.

`refuseHostLoop` (the same file) looks as main runs. `serveRows` answers each row inside an async context that names it (`rowBeingAnswered` in `crossing.ts`), which the promises and timers the row starts carry with them, and each call through `workspace-host-client.ts` asks whether it is in one. A development run and a test throw, and the test that did it fails at its end even where a caller caught that (`hostLoopsSeen`); a release reports it, once for each row and procedure, and lets the call go on. The exceptions are the same list: what one may ask while main answers the host is its `asks`. The context is over once main has answered, or the host has given up on the call, so work a row starts and leaves running may ask, and a stream's items may too. A notice has none, since the host waits on nothing it starts. The guard does not see an answer that waits on one of Electron's own events (a page's dialog), whose listeners run in no context, nor one that waits on a promise other code made; the import test is what holds those.

## Restart

The supervisor ([`workspace-host-supervisor.ts`](../../apps/studio/src/electron-main/lib/workspace-host-supervisor.ts)) pings a started host every 5 seconds and kills one that leaves six pings in a row unanswered, counting none while its inspector is open. A kill ends every chat's turn, so 30 seconds is the budget for any synchronous work on the host's thread: each stretch of it stays well under that, behind a worker's time limit (web_fetch's HTML conversion has 15 seconds) or a cap on what it walks where it can grow. The whole-chat rework per record has none ([host-redoes-whole-chat-work-per-record.md](../findings/host-redoes-whole-chat-work-per-record.md)). A watchdog thread in the host takes the held thread's stack first, for the log and Help. The same thread ends the host where main is gone and the host's own thread has not ended it within 2 seconds (`watchParent` on each): on Windows nothing else ends a host held in a loop, since Chromium ends a child whose channel to the browser closed from its IO thread on macOS and Linux only. The same thread takes the stack of each shorter stall, the way main's freeze watchdog does ([what a stall line says](crashes-and-freezes.md#what-a-stall-line-says)), so a `Host thread stalled for <N>ms <calls>; <measures>; <stack>` line in main's log names the JavaScript that held the host. The host starts with a 2 GB heap limit (`HOST_HEAP_LIMIT_MB`, through `--js-flags`), so a runaway ends as `oom` and is started again; a development run opens its inspector on the port `INSTRUMENT_INSPECT_HOST` names (`studio-drive boot --inspect-host`).

A run that ends is followed by the next after 1, 5 and then 15 seconds, up to three ends an hour. An end that a new run would repeat (another build, a start that failed or timed out, a start the host could not read) is never followed. When no run follows, main tells every window (`workspace-stopped`), and Help says Instrument needs to restart and offers a restart. With no window up and a chat scheduled on this computer, a system notification says so too (`noteChatsStopped` in [`tray.ts`](../../apps/studio/src/electron-main/tray/tray.ts)), since the scheduled runs stop with the host.

When a run ends:

- A call in flight on it fails with `LinkClosedError` and is never made again, since calls are not idempotent. The launch's upgrades, each step idempotent, are the exception: a step the run ended under throws that on, and the upgrades are made again, once, on the next run (`againOnNextRun`), so a chat on its database alone stays out of the list. A call made between runs waits for the next run (`HOST_RUN_WAIT_MS`).
- Each stream main follows is opened again on the next run and read again whole ([`follow-host.ts`](../../apps/studio/src/electron-main/lib/follow-host.ts)). A window gets a new port and calls each of its streams again.
- Main ends the process trees the run started (`processes.treeStarted`) and its shells.
- The next run reads the turns it cut off as interrupted, and takes up the scheduled runs it had under way.
- After an end that cut off its run (`CUT_OFF`: a crash, or a kill from outside the app such as Force Quit or the system ending it for memory, outside the quit), each chat the host last said was at work (`internal.chats.atWork`, by `Chat.working`, so a chat waiting on a question while a task of its works counts) gets the notification its settling would have, saying it was interrupted (`notifyTurnsCutOff`): no settle comes for a turn cut off, and the run that could be asked has ended.

## Quit

The quit stops the host stage by stage, each stage bounded by its own deadline, so a host that does not answer holds up none of what follows (`workspaceQuitStages` in [`quit-workspace.ts`](../../apps/studio/src/electron-main/lib/quit-workspace.ts)):

1. `stopAgents`: every agent at work stops, while everything main serves them still works.
2. `closeBrowserSessions`: every agent browser session closes.
3. `stopServices`: the servers and watchers agents started end, then the chats' records are disposed.
4. The records copier sends what was just written.
5. The host is asked to `shutdown`, and killed if it has not exited in a second.

The host ignores a stop of the app's process group, so only these stages end it, or main going. Where main is gone (its port closes, or its pid no longer answers), the host writes why to stderr, runs its exit handlers and ends itself with SIGKILL ([`end-at-once.ts`](../../packages/workspace/src/lib/workspace-host/end-at-once.ts)), since `process.exit` waits for every file read under way and one of a file iCloud evicted may never end.

The quit's question reads main's one list of what quitting now would cost ([`quit-reasons.ts`](../../apps/studio/src/electron-main/lib/quit-reasons.ts)): the chats at work and the jobs they left running, asked of the host at each quit, the downloads, the scheduled chats, and an upgrade of the workspace folder while a step with work runs (a step that only looks and finds its work done, as on most launches, adds nothing). The quit is set up as the start forks the host, before the launch's upgrades, so a quit asked while a step with work runs, or hangs, asks whether to quit anyway, and Quit Anyway stops the host mid-step, which the next launch finishes, each step being safe to cut off as a Force Quit would; no step after it runs, and the one it cut off is not reported (`isQuitUnderWay` in `upgrade-workspace.ts`). A quit asked before then waits and is asked again once the quit is set up (`openWindowsWhileStarting`), and one a logout or shutdown reported meanwhile stays unattended (`requestUnattendedQuit`).

## What crosses, and why it lives where it does

Every function of the workspace config is sorted once in `CROSSINGS`, and `protocol.test-d.ts` fails until a new one is:

| How it crosses | Direction | What it is |
| --- | --- | --- |
| `call` | host to main | Answered once by main (91 rows). |
| `json` | host to main | Answered once by main as JSON text, which costs main one `JSON.stringify` where a large object would cost it oRPC's walk and a structured clone (1 row: the browser's CDP commands). |
| `stream` | host to main | Items main yields until the call's signal aborts (5 rows: the browser's events and four of the copier's). |
| `notice` | host to main | Told one way through the notice lane (20 rows). |
| `mirror` | main to host | Read synchronously from the host's copy of main's state (28 functions). |
| `host` | none | Answered in the host from its start, its own reads of the system and its own files (the model caches and routes among them), and the web search it makes of what main hands it for each (20 functions). |
| Inbox message | main to host | Told one way in numbered batches (`InboxMessage`). |
| Host procedure | main or a window to host | A call or stream of the host's router (`HOST_STREAMS` names the streams outside a `live` or `events` group). |
| Granted port | main to host | A `main`, `host`, `shell` or `window` port, over the control port. |

Why each of the 117 rows main serves lives in main (`WHY_IN_MAIN`):

| Reason | Rows | What holds it in main |
| --- | --- | --- |
| `electron` | 45 | Only Electron's main process has it: the in-app browser's views and sessions (24 rows), printing, the window camera, the Trash, forking a utility process (the shell), the proxy settings and app paths, the crash reporter, the keychain that seals the host's key files, and a ChatGPT or Grok sign-in's callback server, page and window. |
| `secret` | 8 | A credential main keeps encrypted: the Instrument account, its state and the connection made of its token, what a web search is sent with, signed with the account's token, a request signed with it (location), the platform's refusals (refusal reports, a search refused for the plan), and the report of an error the person has no sign of. |
| `main-store` | 23 | A store main writes and its windows read: the agent's settings, the apps' connections, the default models, the model routes the host keeps in the workspace's state, the connections and signed-out accounts the host tells main of, the drafts, the tabless pages and setup guides, the person's history, the workspace's layout marks, main's log. |
| `shared-limit` | 18 | One thing the whole app keeps across runs: the hosted limiter's leases, the records copier, this device's one sender (14 rows), and the process trees main ends when a run does. |
| `person` | 2 | It waits on, or is attributed to, the person at the app: a tab's ask, and a permission macOS asks on the app's behalf. |
| `studio-code` | 7 | It runs the app's own code and files, which the workspace package does not carry: the Instrument folder's icon, Windows' drive names, the installed Mac apps, our API's sign-in setup, and Claude Code's sign-ins, whether main has read them yet, and their usage. Each is asked rarely, and a host without the app goes without them. |

The records copier's rows go through main to main's client of the copier, not over a port of the host's own. The copier is a Node child process (`spawnCopier`) that main starts through the Mac's launcher, so a read of a file iCloud evicted fails at once, and it speaks over Node's IPC channel; Electron hands a port only to a window or a utility process, and a utility process cannot start through the launcher. Main's own stores (device status, tab groups, bookmarks, guides, onboarding, drafts) write through the same client, and the copier is this device's one sender across runs of the host, so it stays main's. What crosses is a call when a chat is trashed or put back, a look once a minute while a window is in front, a take-in of the activity log, and the copier's status and changed files as streams, not a message per record written.

## Secrets

The credential stores (the apps' keys and OAuth tokens, the account's session, the saved model keys, the ChatGPT and Grok accounts) are encrypted with the system's keychain through Electron's `safeStorage`, and only main opens them. All but the account's session are the host's: main unseals each key file as the host starts (and again at the next use of one it couldn't read) and seals one each time the host writes it whole (`keyFiles`, [`key-store.ts`](../../packages/workspace/src/lib/model-access/key-store.ts)), so a sign-in, a token's refresh and the replacement of a refused token run in the host, and a key or token crosses only to be sealed, but for one a person types into a window, which main passes on to be saved. A window shows that an app's key is saved, the day it was, and a long key's last four characters, which is all the host answers of it (`internal.apps.shownKeys`). The apps' keys are in [`stored-keys.ts`](../../packages/workspace/src/lib/apps/stored-keys.ts) and their sign-ins in [`stored-sign-ins.ts`](../../packages/workspace/src/lib/apps/stored-sign-ins.ts). A change settles once it is on disk and fails, in words a person can read, where it isn't; where the file couldn't be read, a read of it fails too, so no app is taken as signed out for it. The accounts and the apps' keys and sign-ins are read one entry at a time: one this build can't parse is written back as it was, until it is signed out of or its app is disconnected. Disconnecting an app takes its keys, then its tokens, then its connection, so one that couldn't be saved leaves the app connected. The host tells main the connections without their keys and the people the accounts name (`noteConnections`), for main's setup facts and the signed-in user. Instrument's connection, with the session token, and Claude's reach the host in main's state (`providerConfigs`, a `mirror`), and a default model call asks main for them afresh (`mainConnections`). Until main has first read Claude Code's status, no Claude account has a connection, so a chat model list, cached or fresh, waits for that read (`claudeAccount.statusKnown`), as main's stand-in list does. The model caches are the host's own files in the computer's folder (`model-caches.ts`), which only the host writes; main reads `model-cache.json` for the list a window shows until the host answers. The routes are the host's too, kept in the workspace's `state.json`, whose other fields main writes: main stays that file's one writer, the host reading the routes once a run and telling main each one it remembers (`storedModelRoutes`). An account check runs in the host (`internal.accounts.check`), its request through the host's model gateway, which a request reaches only from inside the host's process. The host makes a web search itself, asking main each time for what it is sent with: the headers signed with the account's token, the address and the country (`platformSearchRequest`), so main does no more than read the token, and the reply is read and checked in the host (`platformWebSearch`). A request for the location is made by main.

A host that runs without Electron has no `safeStorage`: whatever serves it these rows keeps the stores itself, in the system's own keychain or in a store of its own, and answers the same rows.

## The workspace without the desktop app

The host needs only a process that serves the main contract over ports. Its code runs the same with or without Electron: [`run-host.ts`](../../packages/workspace/src/lib/workspace-host/run-host.ts) is the host, and each entry hands it its start, its ports and where its workers' code is. [`host-main.ts`](../../packages/workspace/src/lib/workspace-host/host-main.ts) is Studio's, in a utility process, its ports from `process.parentPort`; [`host-worker.ts`](../../packages/workspace/src/lib/workspace-host/host-worker.ts) is a plain Node worker thread's, its start in `workerData` and each port posted to it as `{ grant, port }`, reading pages, drawing pictures and watching folders on its own thread and with no watchdog. The workspace starts one way in every process, through `startWorkspace` ([`start-workspace.ts`](../../packages/workspace/src/lib/workspace-host/start-workspace.ts)), which the host's boot, the eval harness, `chat-titles` and `run-workspace` all call.

What runs without the app, in plain Node, and shows what a process has to provide:

- [`host-worker.test.ts`](../../packages/workspace/src/lib/workspace-host/host-worker.test.ts) starts `host-worker.ts` from source in a worker thread, serves main's services on its `main` port, says `hello` and `start` on its control port, and runs a turn against a scripted model on loopback ([`host-worker-from-source.ts`](../../packages/workspace/src/test/helpers/host-worker-from-source.ts)).
- [`headless.ts`](../../packages/workspace/evals/same-behavior/headless.ts), the headless side of the same-behavior check, runs the real workspace with a scripted model and the real records copier, every link over a node `MessageChannel`.
- The workspace package's tests run the host's routers over ports ([`host-run-in-this-process.ts`](../../packages/workspace/src/test/helpers/host-run-in-this-process.ts), [`config-through-main.ts`](../../packages/workspace/src/test/helpers/config-through-main.ts)).

What such a process provides:

- A start (`HostStart`) and the start values (`StartValues`, through `hostSetup.startValues`): its folders, the programs the workspace runs, the device's id. `@instrument-org/workspace/launch` finds the rest as the app does, given the process's own folder (`userData`): the workspace and its machine folder (`resolveWorkspace`, `workspaceMachineDirOf`, `markWorkspaceOpen`), the device's id (`chooseLaunchDeviceId`, kept where `deviceHeldIn` keeps it or wherever the process's own `HeldDevice` does), and the start values from the programs and the system's folders (`workspaceStartValues`).
- The launch's upgrades, from `@instrument-org/workspace/upgrade`: `upgradeWorkspace` before the first `start`, and `upgradeWorkspaceStores` once the copier has looked through the workspace folder, each given its host client's `bootMigrations` and its own steps (`settleDrafts`, `withholdChats`, where notices and timings go).
- A reporter (`installReporter`), where the workspace's errors go. The host's boot installs one that tells main; an eval or a script that starts the workspace itself installs its own beside its config, and a report before one is installed throws.
- Main's state (`MainState`), all of it first and then each change through the inbox.
- Its services (`MainServices`), served through `serveMain`: the twelve the workspace config is built of (the browser, the apps' credentials, the models and the rest), the records copier, a way to start the agent's shell (a child process in place of a utility process), the log, the layout marks and the process trees. A row it leaves out answers that main has none, and a stand-in left for later work answers that it is not served (`notServedYet`). The `electron` and `person` rows are the ones a process without windows answers differently or not at all: no in-app browser, printing, window camera or tab asks. The `secret` rows need a store of its own, and `shared-limit` a copier and a process list.

Studio's main answers every row, so the host's config has every function, and code that reads an optional one (`getUser?.()`) calls it. A process that leaves a row out has it answer that main has no such row, which fails what calls it: one that runs turns answers, at least, `getUser`, `imageModelURI`, `videoModelURI`, `noteConnections`, `noteSignedOut`, `appSettings`, `approximateLocation`, `readBrowserSites`, `browserHasSiteData` and `lookUpSentLinkTitles`, as the test does.

## Request context

The host keeps per-request values in `AsyncLocalStorage` where they belong to one request and reach code through something that passes no argument: just-bash's interpreter, which calls the shell's commands; the script channel and the bash worker, which call back into the host from a message handler (each carries the call's context across with `AsyncLocalStorage.snapshot()`); and the timers, streams and promises a request starts. Four per-call collectors could be arguments, and the table says why they are not yet. None carries the config or any part of it: the config is a module value set once per process (`workspace-config.ts`), as the reporter is (`reporter.ts`), and the config's plan is in [the plan](../plans/workspace-in-its-host-process.md#the-workspace-config-after-the-split).

| Store | Request it belongs to | Why it cannot be an argument |
| --- | --- | --- |
| `turn-context.ts` `TURN_CONTEXT` | One tool call's turn | Writes anywhere under a tool call, a task it starts included, are attributed to the turn, and two chats' calls run at once. |
| `shell-commands/command-runs.ts` `runsStorage` | One bash call, or one exec in the bash worker | Each command records its row through the interpreter. |
| `shell-commands/command-runs.ts` `dispatchStorage` | One of the app's commands | The processes it starts file their rows under it, through the interpreter. |
| `shell-commands/output-sink.ts` | One background run | Every native command under it streams to the run's sink; the interpreter and fifteen command factories sit between. |
| `subprocess-tree.ts` `listeners` | One background run | Each process tree started under it is told to the run, from wherever the spawn is. |
| `shell-commands/task-hand-off.ts`, `raised-asks.ts`, `window-pictures.ts` and `lib/apps/guide-hand-off.ts`, each `storage` | One bash call | It can be: each is recorded by a capability, whose context is made from the bash call's `CapabilityScope`, and read by the call's result. That scope is made in two places (`create-bash-env.ts`, and the bash worker's script answer in `bash-worker/client.ts`) from options that cross to the bash worker as data, so the four move to the scope together, beside those options. The window picture already goes through the capability's context (`windowPicture`). |
| `shell-commands/agent-browser-follow-up.ts` `storage` | One bash call | The browser's follow-up, read and written by the `agent-browser` command, which is built without the call's scope. |
| `agent-browser-follow-up.ts` `scriptCalls` | One command a script asked for | The script's `agent-browser` runs through a shell's interpreter. |
| `native-sandbox/reach.ts` `reachStorage` | One shell call's reach | Every native command it spawns is held to it, through the interpreter; outside one, `appNativeReach()` answers from the config. |
| `native-sandbox/seatbelt-refusals.ts` | One bash call | The Seatbelt refusals of what it starts, tagged at spawn. |
| `bash-worker/entry.ts` `currentExec` | One exec in the bash worker | The worker's process-wide forwarders (setup writes, process trees) name the exec that caused them. |
| `workspace-host/crossing.ts` `applying` | One inbox batch being applied | A call the batch's own handlers make, or work they start, must not wait on that batch. |
| `workspace-host/crossing.ts` `rowCall`, in main | One row main answers the host with | What it reaches asks the host from anywhere in main, and must not while the host waits. |
| Studio's `register-crash-diagnostics.ts` `reporting` | One error report | An error raised by anything the report started is known to come from reporting. |

A value that one direct call hands back belongs in its answer or its context instead: the command line's `--out` reads the window picture a capability took through the capability's context (`windowPicture`).

## Security

How a page gets a port, and why a frame inside it gets none, is in [the threat model](threat-model.md#defenses-that-hold-these-lines): main grants a workspace port only to an app window's top frame, a window port serves only `workspace.*`, and the window a call speaks for is the one main named in the grant.
