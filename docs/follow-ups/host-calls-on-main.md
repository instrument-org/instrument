# What the workspace process's calls cost main

**Status:** open · **Check after:** 2027-01-12, or once a beta with the workspace process has run on the team's computers for a week · **Last checked:** 2027-01-02

## What we're waiting to learn

Whether the calls the workspace's host process makes of main (the config rows and services main serves it over the `main` port) hold main's thread, which of them, and for how long. Main serves the host about a hundred rows: browser commands, screenshots, print previews, file checks, the copier's relay. Moving the agent out of main only helps the windows if what main still does for it stays short. The served port's calls are recorded for the stall log as a window's calls are (`trackRPCForStalls` in `workspace-host-process.ts`), each path under `host.`, so a stall during one names it.

## The signal

`Main thread stalled for <N>ms during <procedures>` from `apps/studio/src/electron-main/lib/main-thread-stalls.ts` (shape in [`main-thread-stalls.md`](main-thread-stalls.md)), where a procedure starts `host.`: a call the host made of main that ran on main's thread around the stall. Count those lines, bucket them by duration, then by the `host.` path.

- **No `host.` paths among the stalls:** what main serves the host does not hold it.
- **A few paths account for most:** each is a row that does real work on main (encoding a screenshot, stitching a full page, rasterizing a PDF, a native call per file).
- **`host.` paths in flight only (`in flight: …`), never in `during`:** the call was waiting on something else, and main's thread was held by other work.

## Where to look

Diagnostic logs and problem reports from computers running a build with the workspace process, Mac and Windows both; the stall lines are in every build's log.

## What each answer means

- **None:** nothing to move; close this.
- **A few rows:** move each one's work into the host process, worst first: a host worker for encoding and rasterizing, the native module loaded in the host for file checks.
- **Only in flight:** read what else was running in those stalls before moving anything.

## Result

2027-01-02, from main's log on one Apple silicon desktop, 2026-12-26 to 2027-01-02 (3.2.0-alpha.0 to beta.8). 35 of 159 `Main thread stalled` lines named a `host.` call in `during`, 11 of them a second or longer. `host.notices.post` was in 21, 9 of those a second or longer, and every other path in 1 to 4.

`notices.post` is a frequent call, and nothing shows it holding main: 20 of its 21 lines had a `(Load)` line at memory pressure 2 or higher within two minutes, 17 of them on two days, CPU was 0 to 27% during them, and the 9 that caught a stack were in code that has nothing to do with notices but for one decoding an RPC message: a settings parse, a program starting, a timer. A MacBook on the same builds logged no main stall of a second or longer. So there is no row to move yet. Windows is still unread, and is what keeps this open.
