# How late the main thread runs under a quarter second

**Status:** open · **Check after:** 2026-12-19, after a week on a beta that logs the line · **Last checked:** never

## What we're waiting to learn

Whether an agent working makes the main thread late often enough to show in the in-app browser. The main thread hands every wheel turn, key and network request to a page, and the stall log ([main-thread-stalls](main-thread-stalls.md)) starts at 250 ms, where a scrolled page drops a frame at 16 ms. The answer weighs step 2 of [`agent-turn-off-the-main-thread.md`](../plans/agent-turn-off-the-main-thread.md) by frames rather than by stalls.

## The signal

`Main thread delay: quiet n=… p50=… p95=… p99=… max=… over8=… over16=… over50=…; agent n=…`, once a minute while a window of the app is in front, from `apps/studio/src/electron-main/lib/main-thread-delay.ts`. `quiet` is the samples taken with no chat's transcript changing in the last second, `agent` the rest; a part with under 100 samples is left out. `over16` is the share of samples a whole 60 Hz frame late or more.

Add up `n` and `n × over16` per part across the lines of a day of real use, on the laptop first, and compare the two shares.

## What each answer means

- **`agent` over16 several times `quiet`, and above a few percent:** pages lose frames while an agent works. Evidence for the process split; read which work it is from the stall lines' stacks.
- **Both low and alike:** the shared thread is not what a page feels. Look at the per-request listeners and the guest's resize path instead.
- **`quiet` high by itself:** something on the thread runs with no agent. Name it before anything else.
