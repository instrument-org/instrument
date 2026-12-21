# What still moves by itself in the app's window on slower computers

**Status:** open · **Check after:** 2027-01-11, after two weeks on a release that logs the line · **Last checked:** never

## What we're waiting to learn

Which parts of the app's window jump when an answer from main comes late. On a fast computer the answers land together and nothing shows, so the sidebar's late names were found only by watching someone else's slower computer. The `jumps.mjs` script finds the jumps on screens someone thinks to point it at, with a small workspace; this line finds them in real use.

## The signal

`Layout shifts: n=… atLaunch=… max=…px; most: <element> <N>px/<shifts> at <N>ms, …`, scope `frames`, from `apps/studio/src/client/lib/layout-shifts.ts`. A window's first line comes 15 seconds after it starts, and later ones five minutes after a shift. A window whose contents hold still writes none.

- `n` is the shifts Chromium's Layout Instability API saw in which something moved 4 px or more with no click, press or key in the half second before, and `atLaunch` those in the window's first ten seconds.
- `most` is the three things that moved farthest, by role or tag and the app's own `data-` attributes, never by their words. `at` is when the first of its shifts came, from the window's start.
- A bare `div` has no such attribute near it. Run `jumps.mjs` on the screen that was up to name it.

With no lines at all from a slow computer, check that it runs a build carrying the line before reading it as good news.

## Where to look

The main log on the slower test hosts first, then the laptop and the primary Mac, and problem reports, which carry the main log's last lines.

## What each answer means

- **`atLaunch` is 0 or the moves are the developer strip's:** launches hold still. Close this and keep the line for reports.
- **The same element in many launches:** its answer comes late. Reproduce it with `jumps.mjs`, then show what the window kept from last time or hold its room.
- **Many shifts away from launch, all in a transcript:** a reply arriving moves what is below it, which is meant. Leave the transcript out of the count.
