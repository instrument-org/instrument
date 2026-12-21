# Whether two seconds is the right wait for an evicted workspace record

**Status:** open · **Check after:** 2027-01-18, once a build with the wait has been out for a few weeks · **Last checked:** never

## What we're waiting to learn

With Optimize Mac Storage on, macOS can evict the workspace's `workspace.json`, which the app reads first at launch. The launch downloads it and waits up to two seconds (`RECORD_DOWNLOAD_WAIT_MS` in `open-workspace.ts`) before setup shows "Finding your Instrument folder". Before the wait, 6 of 34 launches over two weeks on one Mac short of disk space showed that page for a file of 291 bytes. The one download timed at a real launch took 387 ms, and six evicted test files took 240 to 290 ms each. We want to know whether two seconds covers real downloads, and how often a launch waits it out for nothing.

## The signal

- **`Workspace record in the cloud: downloaded after <ms> ms`**: the wait worked, and no page was shown.
- **`Workspace record in the cloud: still not here after <ms> ms`**, then `Not opening <path>: cloud`: the wait ran out and setup's page showed. The time from there to `Workspace <id>: opened at` is about how much longer the download took.
- **Neither line:** no launch found its record evicted.

## Where to look

The installed app's main log on a Mac with Optimize Mac Storage on and little free disk space, and the log lines problem reports carry. Count launches (`Workspace <id>: <path>`) as well as waits.

## What each answer means

- **Nearly all downloaded, well under a second:** keep the wait and close this.
- **Downloads often landing just past two seconds:** raise the wait a little.
- **Mostly still not here, by a long way:** the service was offline or stuck, and the wait only delays the page. Skip it while the computer is offline, or shorten it.
