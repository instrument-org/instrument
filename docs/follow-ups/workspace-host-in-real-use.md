# How the workspace's host process does in real use

**Status:** open · **Check after:** 2027-01-13, once beta builds with the host have run on the team's computers for three weeks · **Last checked:** never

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
- Main's log at quit: `Quit teardown: started` to `Quit teardown: exiting`, and `Workspace process <pid> shut down in <n>` or `did not shut down in <n>; killing it`.
- Problem reports titled `Instrument stopped responding` or `Instrument ran into a problem (<reason>)`, and hang reports.
- None of these past their usual range in three weeks: the host is fine in real use, and the remaining measurements wait for a reason.

## Where to look

Main's log on the team's Macs (Apple silicon and Intel) and Windows computers running beta builds, and the problem reports from those builds. Count quits, stalls and `(Load)` lines as well as the slow ones, so each is a rate.

## What each answer means

- **Quits past 2 s or a kill at quit, more than once a week on one computer:** profile that computer's quit under its own memory pressure and fix what holds it.
- **`hostDelayMaxMs` over 1000 more than a few times a day:** find the call that held it from the `Host thread stalled` lines around it (the host inspector, `studio-drive boot --inspect-host`, on the case they show) and move that work off the host's thread, the way picture encoding and file watching were.
- **A `Host thread held` line, or a stall past 10 s:** treat it as a near kill (the budget is 30 s, `HOST_UNANSWERED_PINGS_LIMIT`), and bound the work its stack or calls name.
- **Host heap growing with chats working, past 1 GB:** build the seven-chat fixture and measure; the heap cap is 2 GB (`HOST_HEAP_LIMIT_MB`).
- **A Windows start or turn slower than the Mac's by more than Defender's usual scan:** measure with Defender on and off on the Windows test host.
- **Nothing:** close it, and leave code signing, the fuse and the event-queue input for a time a change needs them.

## Result
