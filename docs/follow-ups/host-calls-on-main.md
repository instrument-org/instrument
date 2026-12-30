# What the workspace process's calls cost main

**Status:** open · **Check after:** 2027-01-12, or once a beta with the workspace process has run on the team's computers for a week · **Last checked:** never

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

Not checked yet.
