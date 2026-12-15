# A third sighting of the quit-teardown livelock

**Status:** open, passive · **Check after:** 2027-01-15, or at once after an update that left the app spinning with no window · **Last checked:** 2026-12-10

## What we're waiting to learn

[`quit-teardown-can-livelock-the-app.md`](../findings/quit-teardown-can-livelock-the-app.md) has two sightings, both on macOS, both when installing an update from the prompt. The app quit its window but kept a process at full CPU. The finding records what is known. This check exists so a third sighting gets captured instead of force-quit and forgotten: it would confirm or drop the leading suspect (a home-folder search with an `EPERM` neighbor) and show which microtask spins after the last stage line.

## The signal

- A process left at 100% CPU with no window after `Quitting to install the staged update`. That is the sighting itself.
- In the main log, the last `Quit teardown: <stage>` line before the process was killed. Normal is `exiting`.
- Not evidence: a missing `exiting` line on its own, since a quit can end before the log flushes. Also not evidence: `graceful_exit: true` in a crash report, which the finding shows lies for this failure.

## Where to look

Any Mac that just installed an update from the prompt. When it happens, sample the spinning process before killing it (`sample <pid> 5`), and keep that output with the log.

## What each answer means

- **A sighting with a sample:** add it to the finding as the third sighting, and name the spinning frame.
- **No sighting by the check date:** move the date out once. Close it after that if update installs have kept working, and leave the finding open.

## Result so far

2026-12-10, the primary Mac's main logs from 2026-09-29: no sighting. Of 24 update installs whose next launch is logged, every one launched again within 6 seconds of `Quitting to install the staged update` (median 4). Several quits end on `tearing down browser views` or `services settled`, all followed by a launch seconds later, which is the log flush the signal warns about. Builds before the `exiting` stage never logged it. Date moved out once; close at the next check if installs keep relaunching promptly.

2026-12-14, an Intel MacBook Pro (i7-8559U, 16 GB, macOS 15) installing every release from 3.0.4 to 3.1.1 unattended while idle: no sighting. All 7 installs from 3.0.6 on launched again 10 to 11 seconds after `Quit teardown: started`, against a median of 4 on the primary Mac, and every one of those quits ends its log on `tearing down browser views`, where the primary Mac's reach `exiting`. The slower relaunch is likely ShipIt replacing the bundle on a slower machine (not measured); the shorter log fits the flush the signal warns about, though it is the same stage every time.
