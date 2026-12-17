# Crashes and freezes

How Studio's main process notices that the app crashed or stopped responding, writes it down somewhere that outlives the session, and turns the way the last session ended into a problem the person can send. Most of it is in [`register-crash-diagnostics.ts`](../../apps/studio/src/electron-main/lib/register-crash-diagnostics.ts) and [`problem-reports.ts`](../../apps/studio/src/electron-main/lib/problem-reports.ts); what a report carries and why is in [`privacy-first-diagnostics-and-feedback.md`](../plans/privacy-first-diagnostics-and-feedback.md).

## While the app runs

The main process is the only one left to record that something died, and a file is the only record that outlives the session. Every file named here is in the userData folder.

- **A throw in main** (an uncaught exception or an unhandled rejection) is recorded as an exception event and the app carries on. The session's last uncaught throw is also written synchronously to `last-crash.json`, since the logger and the exception store both write later than a force-quit might come.
- **A renderer or child process that ends abnormally** is recorded as a `fatal` event with the `process-gone` mechanism.
- **A run that stops drawing on the GPU** is recorded once, as a `GpuFallback` event with the `gpu-fallback` mechanism and Chromium's feature status beside it. Chromium starts a GPU process again when one ends, and after repeated ends it draws in software until the app quits, which slows the app and is otherwise recorded nowhere. `watchGpuFallback` reads the feature status each time Chromium reports a change to it once a GPU process has ended. A run in software from its start ends no GPU process, and the `GpuStatus` line of the launch log says so.
- **An app window that stops responding** is recorded as an exception event with the `unresponsive` mechanism, once per hang, carrying the JavaScript stack Chromium collects from the hung renderer's main frame. Chromium hands that stack only to a page that opts in, so the renderer's HTML carries the `include-js-call-stacks-in-crash-reports` document policy (`RENDERER_DOCUMENT_POLICY` in [`renderer-host.ts`](../../apps/studio/src/electron-main/lib/renderer-host.ts)); a hang outside JavaScript records the event without one. In-app browser pages are not watched.
- **A native crash** leaves a minidump: Crashpad runs with uploading off and keeps them under `crashDumps`. Electron leaves the main process without Crashpad until JavaScript starts it, so `boot.ts` starts it before anything else of the app loads, and `--crash-reporter-directory=<absolute path>` puts the dumps in a folder a person names, for a launch run by hand to collect one. Each stage of a launch is written to `startup-stages.log` as it begins, synchronously ([`startup-stages.ts`](../../apps/studio/src/electron-main/lib/startup-stages.ts)), so a launch that dies before the logger writes still says what was running; the minidump carries the stage as `startup_stage`. It also says which version the launch was, and how it ended when it ended in an orderly way, which [the recovery window](#when-the-app-doesnt-open) reads.
- **The session marker**, `app.lock`, is written at start and removed on Node's `exit`, which every orderly ending reaches, or when a Windows session ends, which ends the process before `exit`. It names its process, so a second instance sharing the data folder leaves a live one alone.
- **The stall monitor** ([`main-thread-stalls.ts`](../../apps/studio/src/electron-main/lib/main-thread-stalls.ts)) runs a 100 ms timer on the main thread and logs each tick 250 ms late or more, less any time the freeze watchdog found the whole process held (`heldMs`, below), naming the RPC procedures that ran meanwhile, what it measured across the stall and the stack the watchdog's worker took during it ([what a stall line says](#what-a-stall-line-says)). It can only log a stall once the stall is over, so a main thread that never comes back is invisible to it.
- **The freeze watchdog** (below) sees the stall that never comes back.
- **The slow frame line** ([`slow-frames.ts`](../../apps/studio/src/client/lib/slow-frames.ts)) is the app window's own: it adds up the frames the window took 50 ms or longer to draw and names the scripts that took the most time, a line every five minutes at most and none while the window keeps up ([what it says](../follow-ups/slow-frames.md#the-signal)).
- **The quit watchdog** ([`quit-watchdog.ts`](../../apps/studio/src/electron-main/lib/quit-watchdog.ts)) is a worker armed when quit teardown starts, which kills the process if teardown overruns its deadline, since that deadline is a timer on a main thread that may be stuck.

## The freeze watchdog

The main thread also hands every click and key to the windows, so a main thread that stops getting back to its event loop is an app that does not respond at all, even with every renderer free. A loop that never yields does this, and so does a loop of promises that settle at once, since microtasks never let a timer run. Without the watchdog such a freeze ends in a force-quit that the next launch can only call a session that did not close properly.

[`freeze-watchdog.ts`](../../apps/studio/src/electron-main/lib/freeze-watchdog.ts) starts a worker thread ([`freeze-watchdog-worker.ts`](../../apps/studio/src/electron-main/lib/freeze-watchdog-worker.ts)) beside the stall monitor, once the app is ready. Main adds one to a counter in a `SharedArrayBuffer` on every stall monitor tick. The worker reads it every second ([`main-thread-freezes.ts`](../../apps/studio/src/electron-main/lib/main-thread-freezes.ts), where the decisions are kept apart from the timer and the files so tests drive them with made-up times):

- **Frozen:** the counter has not moved for 10 s, counting checks that came on time and starved time (below). The worker appends one line to the log itself, in the log's own format, since main's logger appends from main's event loop and writes nothing during a freeze: `Main thread frozen for <N> s, CPU <user>% user and <system>% system, and counting; <stack>`, with `, <S> s of it with the whole app starved` after the length when some of it was. The stack is the one taken when the stall began ([below](#what-a-stall-line-says)), or `JavaScript out of reach` when main has not answered the question since. It also writes `main-freeze.json`: the process, the build, when main last moved the counter, how long it has been stuck, how much of that was starved (`starvedMs`, missing from a marker an older build wrote, read as none) and the CPU. It writes the marker whole and renames it into place, again every 5 s for the first minute and every minute after that.
- **Starved:** a late check (below) when the counter had not moved at the check before it either. Main was stuck before the whole process was held up, as when the system swaps so hard that the app gets a moment of CPU every few seconds and main makes no progress in any of them; every check then comes late, so leaving late time out would never reach 10 s. That time counts toward the freeze, and is not held time. Main stuck and then the computer asleep looks the same and counts the same way, the sleep reported as starved.
- **Held, not frozen:** a check that came more than 2 s after the one before, when main had moved the counter by the check before it, means the worker was held too: the computer slept, or the system throttled the whole process. The first check after a wake often comes before main has beaten again, and is held all the same, since main moved the counter at the check before. That time is not counted as a freeze; the worker adds it up in a second shared slot, which main reads as `heldMs` (`@instrument-org/shared/process-holds`). The stall monitor judges a late tick 1.5 s after it runs, once the worker has checked, and takes out of it the held time no earlier tick took, so a sleep or a Mac's dark wake is not logged as a stall.
- **Recovered:** the counter moves again. The worker removes the marker and tells main, which logs `Main thread came back from a freeze of <N> s, …` through the alarms gate (`@instrument-org/shared/alarms`), once an hour at most. The stall monitor logs the same stall's exact length when it ends.

The CPU is the whole process's, from `process.cpuUsage()` in the worker, in percent of one core. A loop shows near 100% user; a call blocked waiting on something (a file on a network disk, a lock) shows near nothing. The marker and the report carry the CPU and no stack; the stack is in the log line alone.

A launch logs at most 20 freeze lines, then one saying the rest are left out. The worker is unref'd, so it never keeps the app from exiting. Measured in development on macOS, the worker uses about 3.8 MB of heap (4.5 MB allocated, most of it Node's own start) and adds 4 to 7 MB to the process, and it keeps its thread busy about 24 ms a minute: the freeze check once a second, and the stack sampler's look at main's last beat about three times a second, which is 13 ms of that. Nothing in it is platform-specific: worker threads, `Atomics` and `process.cpuUsage()` work the same on Windows and Linux, where the CPU is likewise the whole process's.

A development run or a preview build freezes main for a minute on `SIGUSR2` (`kill -USR2 <pid>`, macOS and Linux), to check the watchdog in a build; a shipping build does not listen.

A freeze that starts before the app is ready, while launch work runs before the stall monitor starts, is not seen. A main process paused at a debugger's breakpoint for 10 s is frozen to the watchdog like any other.

## What a stall line says

`Main thread stalled for <N>ms <procedures>; <measures>; <stack>`, three parts set apart by `; `:

```plaintext
Main thread stalled for 982ms outside RPC; cpu=93% gc=4ms gcMajor=2ms rss=489MB grew=-13MB back=13s; stack: spinInner (index.js:10:5) < busyLoop (index.js:14:12) < listOnTimeout (node:internal/timers:685:17) < process.processTimers (node:internal/timers:618:7)
Main thread stalled for 914ms during workspace.files.list; cpu=0% gc=0ms rss=489MB grew=0MB front=2s wasBack=3h10m; stack after 661ms out of reach: execFileSync (node:child_process:975:13) < runChild (index.js:17:12) < listOnTimeout (node:internal/timers:685:17)
```

**The procedures** are `during <RPC procedures>` or `outside RPC`, either followed by `(in flight: <procedures>)`: the calls that started or settled since the tick before, and the ones only waiting across the stall.

**The measures** are `key=value` words the stall monitor reads on its own tick, so between stalls they cost the tick two system calls and nothing else:

- `cpu`: the main thread's CPU time (`process.threadCpuUsage()`) between the tick before the stall and the one that ended it, as a share of that stretch, held time left out. Near 100% is a thread that computed, in JavaScript, native code or garbage collection. Near 0% is a thread that waited: on a call that blocks, on memory the system had compressed or swapped out, or for a core.
- `gc`: how long the main thread's garbage collections ran inside the stall, with `gcMajor` after it for the part that was major collections when that is a millisecond or more. They come from a `perf_hooks` observer that runs only when a collection has happened.
- `rss` and `grew`: the process's resident memory when the stall ended, and how much it grew across it. Growth beside a low `cpu` is memory brought back in; beside a high one it is allocation.
- `front` or `back`: how long a window of the app had had the keyboard when the stall ended, or how long none had. `wasBack` after `front` is how long the app had been away before it came forward, so a stall on coming forward reads `front` of a second or two with a long `wasBack`.

**The stack** is taken by the freeze watchdog's worker ([`main-thread-stacks.ts`](../../apps/studio/src/electron-main/lib/main-thread-stacks.ts)). On every tick main also writes the time of the beat into a shared slot. The worker sleeps until that beat would be 350 ms old, the tick plus the stall threshold, which while main keeps time is a look at the slot about three times a second. When main is that late the worker asks it one question: it opens an `inspector.Session`, connects it to the main thread, has it evaluate `new Error().stack`, and disconnects on the answer. Node hands the question to V8 as an interrupt, which a running loop takes at its next function call or loop turn, so the stack is the code in mid-flight, about a millisecond after it was asked. Nothing is paused or profiled, no inspector domain is enabled, no debugger port opens, and there is one question a stall.

A frame is `name (file:line:column)`, innermost first, the eight innermost and the three outermost of a deep stack. A file is named without its folders, a package's file from the package's name down, so a line carries function names and places in the bundle and nothing else: no arguments, no values, no path.

What the last part says:

- `stack: …`: main answered at once. It was running this JavaScript.
- `stack after <N>ms out of reach: …`: main took that long to answer, because it was not at JavaScript V8 could interrupt: inside a native call (a synchronous file read, a child process run synchronously), in a garbage collection, or not running. It answers at the first function call after that, so the frames are where JavaScript carried on. The outer frames name the handler that was running; the innermost can be the line after the call that blocked, or the next thing the thread did when the blocked call's caller had nothing left to do.
- `no JavaScript on the stack after <N>ms out of reach`: main answered from its event loop with nothing running. The stall was outside JavaScript altogether.
- `no stack taken`: the worker's own check came a second or more late, which is the whole process held, or it was still waiting on an earlier question.
- `no stack (<reason>)`: the session could not be opened or answered with an error. The worker stops asking for the rest of the launch, and main logs `Could not take the main thread's stack: <reason>` once.

Each stall line is followed, a minute apart at most, by the load line ([`load-note.ts`](../../apps/studio/src/electron-main/lib/load-note.ts)), which otherwise appears when what the windows draw changes. After its counts it carries the app's memory in megabytes: resident memory summed by process type (`mainMB`, `gpuMB`, `renderersMB`, `utilityMB`), `windowRenderersMB`, the part of `renderersMB` that draws the app's own windows rather than pages, `mainFootprintMB`, which also counts what the system compressed or swapped out of the main process, the system's `freeMB` and `swapUsedMB`, and on macOS `memoryPressure` (1 normal, 2 warning, 4 critical), read with `sysctl`.

## When the app doesn't open

Help can offer a report only once the app is open. An app that stops on every launch is met by the recovery window instead: a small window with Check for updates, Try again and the startup log to send.

Every launch asks whether to open it, in `boot.ts`, before anything of the app loads. The answer comes from `startup-stages.log` alone ([`startup-history.ts`](../../apps/studio/src/electron-main/lib/startup-history.ts)). A launch notes `started` once its windows are up, so one that stops while the workspace opens has not started. Reading back from the newest launch to the last one that noted `started` or was of another version:

- A launch that died or threw counts. Left out are one still running, one that handed over to the app already open, one that ended on purpose (a quit, an update, the relaunch for the keychain: a `failed` line is absent and the exit code is in the log; a quit of a launch that had sat at one step for 15 s counts, since a launch that hangs with its first window up is closed like any other), one that ended while it waited on the person (the keychain guide and the Mac's own prompt, the wrong-architecture warning, the offer to move to Applications: `waitForAnswer` notes the question, and it is the launch's last line), and one from before the computer last started. A workspace made by a newer build is said in a window of its own, which notes `started` as any window does.
- One launch that died opens the app as usual, and Help offers its log. Two in a row open the window, and so does one that threw.
- The launch after the window always tries the app, whether it came from Try again or from opening the app by hand, so the window never stands between a person and an app that works again. If that launch stops too, the next one opens the window, which then leads with downloading a fresh copy.

[`start-recovery.ts`](../../apps/studio/src/electron-main/lib/start-recovery.ts) gives that launch the folder `Recovery/` in userData for everything Chromium keeps and takes the single-instance lock there, so it neither opens the data the app stops on nor holds the app's lock. It draws without the GPU and reads no keychain. Opening the app again while the window is up brings the window forward, and a link or file opened meanwhile goes to the launch Try again starts. Whatever fails on the way, the app is opened as usual: an error before Electron is ready lets the same launch go on, and a window that fails or is not up in 15 s starts the app again.

A launch that throws while still running, rather than dying, starts the app again itself (`handleBootFailure`), and that launch reads the failure from the log and opens the window, so the window never shares a process with an app that half started. An error box says what failed instead when the log doesn't have the failure, when the launch just before threw too, or when its window couldn't come up, since starting again would go around.

The window closes by itself once the app has opened beside it, which it looks for in the log each second. Another version does that, since a launch counts only its own version's failures: a fresh copy downloaded from the window opens as usual.

The window ([`recovery-window.ts`](../../apps/studio/src/electron-main/windows/recovery-window.ts)) is a page with no script of its own, each button a form submit the main process reads. It loads the updater only when someone presses Check for updates, and where that can't update it offers the download from the website. The log it shows is the text it sends ([`startup-log-report.ts`](../../apps/studio/src/electron-main/lib/startup-log-report.ts)): the steps of the last two launches that failed, redacted as reports are, sent signed out with the address to answer as `reply_to` when the person gives one.

A development run opens the window only with `INSTRUMENT_RECOVERY_WINDOW=1`, since it is stopped partway all the time. With that, `INSTRUMENT_CRASH_AT_STAGE=<stage>` in a test copy makes the launches that bring it up.

## At the next launch

`registerCrashDiagnostics` reads what the last session left, before any store opens:

1. `last-crash.json`, folded into the log and the exception store, then removed.
2. `app.lock`: still there, and not held by a running process, means the last session never exited. One started before the computer last started ended with the computer, which is not counted, and so is one whose marker names what the system sent to end it: a quit the system starts (a signal, a logout, a shutdown) writes its source into the marker as it begins (`noteSystemEndingSession`), since the system may kill the process before its teardown reaches `exit`.
3. `main-freeze.json`: still there, and not held by a running process, means a session ended frozen. It is logged and removed, and handed on when it names the same process as `app.lock`.
4. The minidumps written since the last start that reported any, logged by path.

Once the app is ready (redacting a report needs the signed-in accounts), `recordEndedSession` turns that into one problem for Help, or none:

| Last session                                   | Problem                                      | Kind and fingerprint                             |
| ---------------------------------------------- | -------------------------------------------- | ------------------------------------------------ |
| Exited                                         | none, whatever it survived                    |                                                  |
| Stopped before the app opened                  | Instrument didn't open, or none once the recovery window has offered it | `crash`, of the stage it stopped at |
| Never exited, frozen at the end                | Instrument stopped responding                 | `hang`, of `main-thread-freeze`                  |
| Never exited, a throw or a dump on record      | the throw's own words, or Instrument quit unexpectedly | `crash`, the throw's fingerprint, or of `native` |
| Never exited, nothing on record                | Instrument didn't close properly              | `hang`, of `unclean-exit`                        |

A freeze wins over a throw or a dump, because the freeze is what ended the session; its report says how long main was frozen, since when, and the CPU, and carries the recent exceptions without calling any of them the cause. In development, stopping the dev server ends every session without exiting, so only a freeze or a crash is recorded there, never the bare hang.

Waiting problems are kept in `pending-problems.json`, one per fingerprint with a count, until the person sends or dismisses them from Help, or until the next launch sends them when they turned on sending error reports automatically. The reports service knows four kinds (`crash`, `hang`, `error`, `feedback`) and groups reports into issues by fingerprint, so a freeze is a `hang` with a fingerprint of its own and needs nothing new from the service.
