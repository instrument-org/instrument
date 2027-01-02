# How the workspace's host process does in real use

**Status:** open · **Check after:** 2027-01-13, once beta builds with the host have run on the team's computers for three weeks · **Last checked:** 2027-01-02

## What we're waiting to learn

The workspace runs in its own process ([the plan](../plans/workspace-in-its-host-process.md)). Its checks before the beta ran on development and packaged builds on four kinds of computer, mostly with stand-in models and short sessions, and left questions that only real use, or a computer we did not have, can answer:

1. **Quit under memory pressure.** On the Apple silicon Mac under memory pressure, 7 of 18 quits went past 400 ms with the host against none of 18 with the agent in main, with no process found lingering. Does a laptop under real pressure quit slowly, or hang?
2. **The host's event loop under real load.** One thread serves every chat in a workspace. How long does it get held with several chats and tasks running, and does a long hold line up with a slow stream or Stop?
3. **Many chats at once.** The seven-chat case was never built. Does memory or the host's delay grow with the number of chats working?
4. **Windows with Defender scanning.** The Windows checks ran on a test host; Defender's scanning of the host and shell processes as they start was not measured.
5. **Code signing and the inspect fuse.** A packaged build's code signing time was not measured, and the stack sampler was not run with the inspect fuse off.
6. **Input during a hold.** The hold measurements sent input through CDP, not the system's event queue.

## The signal

- Main's log, `(Load)` lines: `hostDelayMaxMs=` (the longest the host's event loop was held since the line before) and `hostHeapMB=`, beside the windows' counts. A `hostDelayMaxMs` over 1000 is a hold a person feels in every chat of that workspace.
- Main's log, `Main thread stalled for <n>ms` lines, and the `in flight:` calls each names.
- Main's log, `Host thread stalled for <n>ms during <calls>` lines, the host's own: the calls its ports served during the stall, its CPU share, the garbage collection and memory across it (`gc=`, `rss=`, `grew=`), and, after the last `; `, the stack of the code that was running, in main's stall line's words ([what a stall line says](../architecture/crashes-and-freezes.md#what-a-stall-line-says)). They say during what the host was held, which `hostDelayMaxMs` cannot, and whether one chat's work held the others.
- Main's log, `Host thread held for <n> s` lines from the host's watchdog, written while the host is held 5 s or more, and the one with a `stack:` taken before a kill.
- Main's log, `Workspace process <pid> answered no ping in 30s, using next to no CPU; leaving it up to 5m`: a wait the heartbeat did not kill. The next line for that pid says how it ended: `answered a ping again after <n> unanswered`, or the kill at 5 minutes.
- Main's log at quit: `Quit teardown: started` to `Quit teardown: exiting`, and `Workspace process <pid> shut down in <n>` or `did not shut down in <n>; killing it`.
- Problem reports titled `Instrument stopped responding` or `Instrument ran into a problem (<reason>)`, and hang reports.
- None of these past their usual range in three weeks: the host is fine in real use, and the remaining measurements wait for a reason.

## Where to look

Main's log on the team's Macs (Apple silicon and Intel) and Windows computers running beta builds, and the problem reports from those builds. Count quits, stalls and `(Load)` lines as well as the slow ones, so each is a rate.

## What each answer means

- **Quits past 2 s or a kill at quit, more than once a week on one computer:** profile that computer's quit under its own memory pressure and fix what holds it.
- **`hostDelayMaxMs` over 1000 more than a few times a day:** find the call that held it from the `Host thread stalled` lines around it (the host inspector, `studio-drive boot --inspect-host`, on the case they show) and move that work off the host's thread, the way picture encoding and file watching were.
- **A `Host thread held` line, or a stall past 10 s:** treat it as a near kill (the budget is 30 s, `HOST_UNANSWERED_PINGS_LIMIT`), and bound the work its stack or calls name.
- **A `leaving it up to 5m` line:** find what it waited on from the calls and the stack of the `Host thread stalled` line logged once it was back; one killed while waiting has neither, since a thread outside JavaScript answers no question. One that answered again is a kill avoided; one killed at 5 minutes, or more than one a week, means that lookup belongs off the host's thread.
- **Host heap growing with chats working, past 1 GB:** build the seven-chat fixture and measure; the heap cap is 2 GB (`HOST_HEAP_LIMIT_MB`).
- **A Windows start or turn slower than the Mac's by more than Defender's usual scan:** measure with Defender on and off on the Windows test host.
- **Nothing:** close it, and leave code signing, the fuse and the event-queue input for a time a change needs them.

## Result

2026-12-23, questions 1 and 3, on an Intel MacBook Pro (4 cores, 16 GB) running a development build with a stand-in model. Each chat's turn streamed text in ten steps that each ended in a shell call, about a minute a turn. The other questions, and real use on this kind of computer, still wait for the beta.

**Many chats at once (3).** 20 rounds over 7 boots, each of 1, 3 or 7 chats working together. Leaving out each boot's first round, the longest the host's event loop was held in a round was 28 to 118 ms (the median of those maxima 73 ms with 1 chat, 61 ms with 3 and 82 ms with 7), and its 99th percentile delay grew with the count, from 7.5 ms with 1 chat to 9.6 ms with 3 and 14.6 ms with 7. The host's heap peaked at 110 to 133 MB with 1 or 3 chats and 142 to 185 MB with 7, and was back at 91 to 108 MB after garbage collection in every round, so nothing built up across a boot; its resident memory peaked at 230 to 369 MB. Main's event loop was held at most 52 to 85 ms whatever the count. Stop was answered in 49 to 110 ms and the chat was idle 147 to 272 ms after it. No round logged a stall line.

**A development build's first turn.** Each boot's first round held the host once for 210 to 258 ms. The development script starts the app with `NODE_OPTIONS=--enable-source-maps` (`dev` in `apps/studio/package.json`, and `studio-drive boot`), the host's process takes main's environment (`threadPoolEnv`), and the first error stack the host builds makes Node parse the bundle's source map: a profile of one first round put about three quarters of a 243 ms hold in Node's source map parsing. The first message of 7 of the 15 quit boots below logged a `Host thread stalled` line of 271 to 379 ms, and the one whose stack was taken was in that parse. So first-turn timings from a development build read high.

**Quit under memory pressure (1).** 15 quits by SIGTERM (`studio-drive stop`) with 7 chats working 20 s into their turns: 5 with no memory pressure, 5 with the kernel's pressure level held at warning by another process (5 to 7.5 GB held) and 5 at warning with 1.5 GB more (7 to 8.25 GB). The teardown (`Quit teardown: started` to `exiting`) took 247 to 387 ms with no pressure, 262 to 358 ms at warning and 278 to 494 ms with more: 1 of 15 went past 400 ms, none past 2 s, and nothing was killed. Stopping the agents took 140 to 313 ms of it, the host shut down in 45 to 77 ms, and every process of the app was gone 0.9 to 1.2 s after `studio-drive stop` started. The one long hold under pressure was main's, 1111 ms of major garbage collection with no call in flight. In 4 of the 15 quits the host logged two `The chat records are closed` errors: a shell call the quit stopped settled its step facts after the records were disposed, and the stopped step lost the list of files it changed. The quit's disposal of the records waits for those facts (`stepFactsWritten`).

2026-12-24, question 4, on a Windows 11 ARM virtual machine (6 GB, swapping 3.3 to 3.9 GB) with Defender's real-time protection on, running a development build with a stand-in model over 8 launches.

**Windows with Defender scanning (4).** 6 of 16 host starts went past the 10 s `hello` wait and were killed: two in a row on the first launch after install, two on a later launch and two after a deliberate kill, each pair followed by a start that answered. The starts that answered took 2 to 7 s, most of it the script's load. Each timeout counted toward the restart limit, so the first launch reached a started workspace in 79.5 s against 26.6 s for one that answered first time, and one slow launch plus one crash left Help saying Instrument needs to restart. The wait for `hello` was raised to a minute (`HOST_HELLO_WAIT_MS`) after this run. A Defender recording of one launch that did not time out put 64 ms of scanning on the host's process, so whether the timeouts were Defender's or the small machine's load is open; a packaged build, which Defender scans once per update, was not measured. The shell's first command took 2.4 to 2.7 s and later ones 0.3 to 0.55 s. Killing main ended the host within 0.7 to 2.9 s in 4 of 4 launches, two of them with the host's thread held, and nothing was left running. A second run that day with the minute's wait had no timeout in 9 starts: the slowest, the first start for a new Windows user, took 14.2 s, the others 1.9 to 8.0 s, and the launches reached a started workspace in 9.7 to 46.9 s.

2026-12-24, question 4 again, on a Windows 11 x64 desktop (8 cores, 32 GB) with Defender's real-time protection on, comparing packaged unsigned builds with the host and without it. The relaunches had no stdout, as an app opened from the Start menu has none.

**A packaged build under Defender (4).** Five relaunches of each, alternating, on equal new data, as medians: the window was on screen in 519 ms with the host against 625 ms without, the workspace had started in 1473 against 1064 ms, and the chat list showed in 1874 against 1878 ms. The first `echo` took 104 against 94 ms and the first `git --version` 312 against 309 ms. Idle private memory was 748 against 602 MB, and an idle quit was over in 543 against 348 ms. No `hello` went past its wait. A Defender recording of one launch of each put 974 ms of scanning on the app with the host and 815 ms without. The first launch after an install, three of each, showed the chat list in 3482 against 2864 ms, and the host's thread was held for 809 to 877 ms by the sandbox check in each. Hosts killed in the middle of a reply came back in 6 of 6, main killed left nothing running in 3 of 3, and so did a quit with a command running in 5 of 5. Before these, the host's build crashed at every start without a stdout ([the finding](../findings/a-utility-process-with-one-inherited-stream-crashes-windows.md)). A signed build and a long chat history were not measured.

2027-01-02, questions 1 and 2, from main's logs on the two team Macs that ran the host for real, 3.2.0-alpha.0 to beta.8. The only Windows log is six minutes of one start, and none of this is from outside the team, so both are still to read.

**Starts and endings.** On an Apple silicon desktop, over about 146 hours of log activity since 2026-12-26, 18 host starts answered in 236 ms to 1 s, and none of them crashed, was killed, restarted or logged a `leaving it up to 5m` line. On a MacBook, over three days, 7 starts did the same. So crash recovery has not run in real use on either.

**Quit (1).** The desktop, often at memory pressure 2 or higher, quit 16 times. 15 logged their end, 199 to 928 ms after the start (median 469 ms, 9 of them past 400 ms), with the host shut down in 24 to 133 ms. The other was the computer itself shutting down. None went past 2 s and no host was killed.

**The host's event loop (2).** The desktop logged 78 `Host thread stalled` lines: 40 under a second, 31 of one to three seconds, 7 longer, the longest 9.5 s, and one `Host thread held` line. 70 of the 78 had a `(Load)` line at memory pressure 2 or higher within two minutes, most fell within three hours, and their CPU share was mostly 5 to 20%, which fits a thread waiting on memory. `hostDelayMaxMs` had a median of 39 ms and a 95th percentile of 166 ms over 1,286 lines, and was past 1000 in 16. The MacBook logged no host stall, 63 of its 297 load lines at pressure 2 or higher included, and its longest `hostDelayMaxMs` was 131 ms. The host's heap stayed under 350 MB on both.

One path of the app's own recurred: 15 of the 78 stacks, and 14 of the 38 that lasted a second or more, were in the directory lookup that names each app, which rebuilt an index of the whole directory for every app it looked up by address. The index is built once per directory since (`catalogEntryAt`): naming 64 apps went from 8.2 ms to 0.6 ms at the median on that computer with no memory pressure. The next reading should have that path on no stack; one that still does means the apps list is read too often.
