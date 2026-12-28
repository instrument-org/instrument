# How often and how long the main thread stalls in real use

**Status:** open · **Check after:** the first update installed on the Windows test host after 2026-12-24 · **Last checked:** 2026-12-24, on the primary Mac only

## What we're waiting to learn

How often the main process stalls during real agent work, for how long, under which RPC procedures, and what the thread was doing: running JavaScript (and which), collecting garbage, blocked in a native call, or waiting on memory the system had swapped out. Most stalls are outside RPC, where the procedures name nothing, so the last question is the one the process split turns on. 7d42233f6 turned the stall log on in every build "so the numbers come from real use before deciding whether the workspace should leave the main process". That decision is step 2 of [`agent-turn-off-the-main-thread.md`](../plans/agent-turn-off-the-main-thread.md). Its own open question: whether an open native menu or dialog reads as a stall.

## The signal

`Main thread stalled for <N>ms during <procedures>` or `… outside RPC`, either followed by `(in flight: <procedures>)`, from `apps/studio/src/electron-main/lib/main-thread-stalls.ts`. Count the lines and bucket them by duration (under 1 s, 1 to 3 s, 3 to 10 s, 10 s and over), then by the `during` procedures.

A build with the stack sampler adds two parts after the procedures, each set apart by `; `, so the procedures end at the first `;`. [What a stall line says](../architecture/crashes-and-freezes.md#what-a-stall-line-says) has every field; a line from such a build:

```plaintext
Main thread stalled for 914ms outside RPC; cpu=0% gc=0ms rss=489MB grew=0MB back=17s; stack after 661ms out of reach: execFileSync (node:child_process:975:13) < runChild (index.js:17:12) < listOnTimeout (node:internal/timers:685:17)
```

Sort each line into one cause, in this order:

1. **Garbage collection:** `gc` is half the stall or more. `gcMajor` says whether it was one long collection or many short ones.
2. **JavaScript:** the last part starts `stack:` and `cpu` is high. Group by the innermost frame that is the app's own (`index.js` or a chunk, not `node:`), then by the outermost, which names what started the work (a timer, an IPC message, a file watcher). A packaged build's names are minified; the release's source maps resolve `file:line:column`.
3. **Memory brought back in:** a low `cpu` with `grew` in the tens of megabytes or more, whatever the last part says, since a thread waiting on a page answers no sooner than one in a blocking call. With `front` of a few seconds and a long `wasBack`, it happened on coming forward. Read the load line that follows (scope `Load`) for `mainFootprintMB` against `mainMB`, `swapUsedMB` and `memoryPressure`.
4. **A blocking call:** `stack after <N>ms out of reach` with a low `cpu` and no growth. The outer frames name the handler; the innermost is where JavaScript carried on, which is often but not always the line after the call that blocked.
5. **Native work:** `out of reach` with a high `cpu` and little `gc`.
6. **Waiting with nothing running:** `no JavaScript on the stack after <N>ms out of reach`, a low `cpu` and no growth: a native modal loop (a menu, a dialog), or the thread kept off the processor.
7. **Unknown:** `no stack taken` or `no stack (<reason>)`. A `Could not take the main thread's stack` warning in the same log means the sampler does not work in that build at all, which is a finding of its own.

`rg -o 'Main thread stalled for \d+ms [^;]*'` gives the lines as earlier builds wrote them, for the duration and procedure counts; `rg -o 'cpu=\d+'` and its like pull one measure.

`during` names only calls that started or settled since the timer last ran, the moments their own code runs on the main thread. `in flight` names calls that were only waiting across the stall, such as a request to the platform API, and is context, not a cause. Builds before the fix put both in one `during` list, which is why `billing.status`, a request that waits on the network, sat on 58 of the first reading's 80 lines. Read only lines from a build with the fix.

## Where to look

The installed app's main log on the primary Mac and on the test hosts, from the first beta whose stall lines can carry `(in flight: …)`.

## What each answer means

- **Stalls of a second or more during agent turns, attributed to workspace calls:** evidence for moving the workspace off the main thread. Take it into the plan's step 2.
- **Only short stalls (under 1 s), or mostly outside RPC:** the plan's step 2 loses its urgency. Look at what runs outside RPC (file watching, window events) before moving anything.
- **Stalls lining up with an open menu or dialog:** the log is measuring a modal loop, not work. Exclude those times and read again.

By cause, on lines that carry one:

- **Mostly JavaScript, in the workspace's own code** (the actor, the stores, message yields): the work the process split moves. This is the evidence for step 2, weighed by how many and how long.
- **Mostly JavaScript in Studio's own code** (windows, menus, the browser view manager): the split would not move it. Fix the named functions where they are.
- **Mostly blocking calls:** the split turns each into a slow workspace instead of a frozen window only when the handler is workspace code; either way the fix is the async form of the call the frames point at ([async access to the synced workspace folder](../plans/async-workspace-file-access.md)).
- **Mostly garbage collection:** a heap problem. Moving the workspace's heap out of main would shrink the collections, which argues for the split on different grounds; look at what main keeps alive first.
- **Mostly memory brought back in, on coming forward:** the system had compressed or swapped the app out while it was away. Moving code between processes does not change what has to come back; a smaller main process does.
- **Mostly waiting with nothing running:** check those times against an open menu or dialog first, as above.
- **Mostly unknown:** the sampler is not working where the stalls are. Fix that before reading anything else from the lines.

## Result so far

2026-10-24, primary Mac, about a day and a half on beta 100 and 101: 80 stalls. 76 were under 1 s, 4 were 1 to 3 s, none longer. By procedure: 53 named `billing.status` alone, 18 were outside RPC, and the rest mixed `billing.status` with file and drag calls. Not decisive, because those builds counted waiting calls as running; the attribution fix landed the same day.

## Result, 2026-11-08

Read the installed main logs on the primary Mac, laptop and Windows test host. Only periods with a confirmed running build carrying attribution fix 09f387a48 were counted: beta.106 on the primary Mac from October 26, beta.105 on the laptop from October 25, and beta.109 on Windows from October 27. Earlier warnings were excluded even when they fell on the fix's release date.

| Computer | Under 1 s | 1 to under 3 s | 3 to under 10 s | 10 s or more | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Primary Mac | 124 | 13 | 1 | 2 | 140 |
| Windows test host | 56 | 5 | 2 | 0 | 63 |
| Laptop | 133 | 181 | 2,649 | 786 | 3,749 |

On the primary Mac, 106 warnings were outside RPC. The longest were 10.8 s outside RPC and 10.5 s during the project-list call, both around launch. Since October 30 there were only 21 warnings: 19 under a second and two outside RPC at 1.0 and 2.2 s. The earlier sample includes four directory-list pauses around 1.4–1.5 s and one message-create pause at 1.1 s. Those remain observations, not proof that agent execution caused the delay.

On Windows, the seven pauses of a second or more clustered around startup and update restarts. The longest was a 5.9 s startup pause involving initial workspace/window subscriptions. None of those longer pauses was attributed to an active agent turn. One 1.4 s outside-RPC pause occurred during an existing session; native-modal effects were not ruled out.

The laptop's raw total is misleading as a measure of foreground freezes. Of its 735 warnings from November 2 through 8, 732 occurred within ten seconds of an OS Wake or DarkWake in the retained power log, including every one of the 142 directory-list attributions in that period. The other three were outside RPC, at 563, 563 and 317 ms. Timer lateness across a wake must be separated before treating a procedure named at that time as the cause. This correlation does not establish how responsive the app was after each wake.

November 1 accounts for 2,719 laptop warnings, including 2,499 between 3 and 10 s, often repeated around 7.5–8.3 s. Retained OS power evidence does not cover most of that period. Background timer throttling is plausible, but neither it nor actual foreground blocking was established. Do not count that historic bulk as confirmed app freezes.

The recent evidence does not show sustained multi-second stalls attributed to agent turns. It does show startup pauses worth tracking and a wake-related limitation in the timer monitor. Keep this open: compare warnings against OS wake and foreground-use evidence before using their rate to prioritize the process split. No controlled menu/dialog check or stack capture was performed.

## Result, 2026-11-26

Read the installed main logs on the primary Mac (since November 8, betas 134 to 2.1.0-beta.5) and the laptop (November 17 to 26), with the laptop's power log for wakes.

| Computer | Under 1 s | 1 to under 3 s | 3 to under 10 s | 10 s or more | Total |
| --- | ---: | ---: | ---: | ---: | ---: |
| Primary Mac | 147 | 9 | 2 | 0 | 158 |
| Laptop | 60 | 63 | 113 | 925 | 1,161 |

On the primary Mac, 10 of the 11 stalls of a second or more were outside RPC; the one inside was 1.5 s during a browser focus call. The worst cluster (4.9 and 5.9 s outside RPC) came minutes before a system memory-pressure event caused by development tools, not the app. No stall was attributed to workspace calls during an agent turn.

The laptop's numbers are not stalls. Node's clock on macOS (`performance.now()` and every timer, libuv's `uv_hrtime` on `CLOCK_MONOTONIC_RAW`) keeps counting while the computer sleeps, so the first tick after a wake is late by the whole sleep. The monitor left out only the time between the power monitor's `suspend` and `resume`, which Chromium sends for full sleeps and wakes, never for dark wakes. A process launched while the computer sleeps, which is every unattended update install overnight, therefore never saw a `suspend`, and logged the sleep before each dark wake as a stall until the next full wake: 996 of the 1,012 stalls inside the power log's coverage came from such a process before its first `resume`, up to 17.9 minutes. The freeze watchdog stayed silent through the same nights, because it treats a check of its own that comes late as the whole process held. Without those, the laptop had 8 stalls in a week, the longest 2.1 s.

By the plan's own reading ("only short stalls, or mostly outside RPC"), step 2 of [`agent-turn-off-the-main-thread.md`](../plans/agent-turn-off-the-main-thread.md) loses its urgency. The commit that adds `packages/shared/src/process-holds.ts` has the freeze watchdog add up the time the process was held, and the stall monitor judges a late tick a second and a half later, once the watchdog has checked, logging only the lateness no hold accounts for. It no longer relies on the power monitor at all. Holding a development build's main process with `SIGSTOP` for 20 and 40 s logged two stalls of that length before the change and none after. No menu or dialog check was done.

## Result, 2026-11-28

The primary Mac's retained main logs, October 26 to November 28: 304 stalls, 277 under 1 s, 22 from 1 to under 3 s, 3 from 3 to under 10 s and 2 of 10 s or more. 248 were outside RPC, where the line named nothing about the cause. The stack sampler, the measures and the memory on the load line were added for that, and checked in a development build on macOS by stalling the main thread four ways: a loop logged `cpu=93%` and `stack:` with the loop's frames, a child process run synchronously `cpu=0%` and `stack after 661ms out of reach:` with its caller's frames, a file read that blocked `cpu=0%` and `out of reach` with only the timer that started it (the reading function had returned before JavaScript could be interrupted), and an allocating loop `gc=277ms gcMajor=84ms grew=644MB`.

Not checked: a packaged build. The packaged app turns off Electron's `--inspect` fuse; a bare Electron of the same version with that fuse off still answered the worker's question from its main process, and the installed release's binary did in its Node mode, but the app itself has not run packaged with the sampler, nor on Windows or Linux.

## Result, 2026-12-09

The Windows test host's main log since November 20, six launches on 3.0.x: 37 stalls, with stacks. By cause:

- **A newly installed binary's first start.** On Windows, starting a program blocks the starting thread while Defender scans a binary it has not seen, and every update installs the bundled ones anew. Measured there: a cold `uv.exe` start blocked its caller 1.1 to 1.3 s, later starts 2.5 ms. The MXC canary ran again after every update (4 stalls, `execFileSync`), since its kept verdict was keyed on the launcher's modified time, and Python setup's uv runs (2 stalls, `spawn` and execa's `readShebang`, up to 2.1 s). The canary's verdict is now keyed on the launcher's `.version`, and the app's own setup runs start their programs from a worker thread (`program-runner.ts`), which left the main thread lagging 11 ms over the same cold start.
- **Settings writes.** 5 stalls in electron-store's synchronous write and `closeSync`, up to 2.6 s, all within about two minutes after the December 1 update. Measured outside that window, the same write takes 0.3 to 4 ms. Not changed: likely the disk was busy with the same post-update scans.
- **Launch after an update with no stack** (13), one activity insert (1), one filter-engine load already fixed in 3.0.8 (1), and one 130 s stall that was the computer asleep.

## Result, 2026-12-16

The first freeze attributed to an agent turn, from a person's problem report on 3.1.1 (macOS): a 48 s hang ending in a force quit. The freeze watchdog's line was `Main thread frozen for 10 s` with JavaScript on the stack, `Node.remove < HTMLElement.appendChild < parse` under `streamTool`: `web_fetch` turning a large page with unclosed tags into Markdown, quadratic in the HTML parser's fix-up of unclosed elements. That work now runs in a worker with a time limit (`lib/html-to-markdown/convert.ts`) on a linear converter, and the page-title read is linear too. It is the case the plan's step 2 waits for: JavaScript in the workspace's own code, during a turn, freezing every window. It was found by a report rather than by the stall log, so the next reading counts freeze watchdog lines under `streamTool` alongside the stall lines.

## Result, 2026-12-24

The primary Mac, 2026-12-09 to 2026-12-24, 37 launches on 3.0.8 to 3.1.16: 318 stalls, 83 of them a second or more, every line with `cpu=` and none with a failed stack. JavaScript was the cause of 4.

- **Memory pressure:** 197 of the 318, and 48 of the 83 long ones, came within 90 seconds of a load line at pressure 2 or higher.
- **Closing file watchers** (`FSWatcher.close`): 36, the longest 8.2 s. After `df9dc20b89` and `6379cfb4ed`, three are left from 3.1.7 on, the longest 761 ms, when a watch is stopped or its folder is replaced.
- **Freezes:** three. One was a watcher closing during a restart, one 674 s of a computer out of memory, and one of 38.6 s has no explanation.

The sort above undercounts memory: under heavy pressure `grew` is small or negative, because the app's memory leaves as fast as it returns. Read the load line's `memoryPressure` before calling a stall a blocking call.

## The foreground check as a chat finishes, on Windows

`windowsForegroundProcessId` in `apps/studio/src/electron-main/windows/app-in-front.ts` asks which process owns the foreground window each time a chat settles or a task's card needs a notification while an app window looks focused. It reads that from user32 through koffi (`windows/windows-foreground.ts`), about 0.6 µs and no process, and starts PowerShell only when koffi or user32 cannot be loaded, logging `Could not read the foreground window from user32` once. PowerShell started from the main thread stalled main 1,035 ms on 3.0.8 right after an update (a team Windows machine's report, whose sender lost typed characters in the feedback window), and 1,015 and 1,016 ms twice on 2026-12-15 on 3.1.x, each with the stack `windowsForegroundProcessId < isAppInFront < showNotification`. The fallback starts it from the program runner's worker (`packages/workspace/src/lib/program-runner.ts`), as setup's runs do. A plain Node process on the same host, started over SSH, was held 16 to 29 ms by the same start either way, so the second-long hold is the app's own conditions and was not reproduced outside it. At the next check, no stall line carrying `isAppInFront` and no user32 warning should appear on the Windows test host; a warning means the packaged addon failed to load there and every check is back on PowerShell.

## Next check

On the laptop, after a week on a beta carrying the held-time commit: expect a handful of stalls a week, none of minutes. Many long stalls clustered on dark wakes would mean holds the watchdog does not see (under 2 s each, or a watchdog that failed to start: look for `Could not start the freeze watchdog`).

On the primary Mac, after a week on the first beta whose stall lines carry `cpu=`: first that the lines end in a stack and no `Could not take the main thread's stack` warning is in the log, on Windows and Linux too. Then sort the stalls by cause as above and take the counts, with the longest of each, to the plan's step 2. Close this once the causes are counted, unless stalls of a second or more keep turning up that the line cannot explain.

On the Windows test host, in the first minutes after an update to a build with the 2026-12-09 changes: no `execFileSync` from the canary and no `spawn` from Python setup. The stores write behind (`stores/store.ts`: a set lands in memory and on disk 250 ms later, off the main thread, flushed on exit), so electron-store's write or `closeSync` should not appear in a stall's stack; one that does names a write made at once (before the app is ready, a key store with no keyring, or the exit's flush).
