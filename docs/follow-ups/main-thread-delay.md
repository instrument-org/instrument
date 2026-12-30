# How late the main thread runs under a quarter second

**Status:** closed 2026-12-27: an agent working makes the thread late more often, but well under 1% of the time on both Macs · **Last checked:** 2026-12-27

## What we're waiting to learn

Whether an agent working makes the main thread late often enough for a page in the in-app browser to lose frames. The main thread hands every wheel turn, key and network request to a page, and the stall log ([main-thread-stalls](main-thread-stalls.md)) starts at 250 ms, where a scrolled page drops a frame at 16 ms. The agent runs in the workspace's host, so what an agent's turn still costs main is mostly serving its browser: the commands it sends a page, screenshots, and the page's own events. The `agent` part against `quiet` says what that costs a page's frames.

## The signal

`Main thread delay: quiet n=… p50=… p95=… p99=… max=… over8=… over16=… over50=…; agent n=…`, once a minute while a window of the app is in front, from `apps/studio/src/electron-main/lib/main-thread-delay.ts`. `quiet` is the samples taken with no chat's transcript changing in the last second, `agent` the rest; a part with under 100 samples is left out. `over16` is the share of samples a whole 60 Hz frame late or more.

Add up `n` and `n × over16` per part across the lines of a day of real use, on the laptop first, and compare the two shares.

## What each answer means

- **`agent` over16 several times `quiet`, and above a few percent:** pages lose frames while an agent works, most likely in browser turns. Read which work it is from the `host.` calls in the stall lines around them ([host-calls-on-main.md](host-calls-on-main.md)) and their stacks, and make that work shorter on main.
- **Both low and alike:** what main does for the agent is not what a page feels. Look at the per-request listeners and the guest's resize path instead.
- **`quiet` high by itself:** something on the thread runs with no agent. Name it before anything else.

## Result

The primary Mac, 2026-12-09 to 2026-12-24, 2,391 lines weighted by `n`: `over16` is 0.64% with an agent working (709,995 samples) and 0.13% without (8,705,954). That is about five times as much, but far under a few percent, so this Mac gives no evidence for the process split.

The laptop, 2026-12-06 to 2026-12-27, 2,044 lines weighted by `n`: `over16` is 0.26% with an agent working (222,924 samples) and 0.09% without (8,785,564). Of its 186 minutes with enough agent samples, 26 had a share of 1% or more and two had 3% or more, the highest 3.9%.

An agent working makes a late sample three to five times as likely, but the share stays far under the few percent that would show in a page, so frames are no evidence for the process split. Stalls of a quarter second and more are a separate question, still open in [main-thread-stalls](main-thread-stalls.md). The Windows and Linux hosts were not read.
