# A tool built to explain a layout warning became the likely cause of a freeze

**Lesson:** Before building something to explain an error, find out what the error costs the person using the app, and measure what the explaining costs in the situation that switches it on.

**Covers:** November 10 to December 1, 2026

## What we believed

A page can ask the browser, through `ResizeObserver`, to tell it when a box on the screen changes size. If the page's response resizes another box too late for the same frame, the browser reports that a frame later and raises a "ResizeObserver loop" error, which does not name the code responsible.

We believed each error was worth tracing, for fair reasons. A loop can appear as a one-frame jump, and the commit that began the tracing said earlier fixes had each cured a real one. One release had reported the error 19 times in an afternoon. A later count matched all 309 unique loop errors on record, from five people, to four causes, three already fixed.

So the app recorded which code ran before each loop. On November 27 it went further: for 10 seconds after a loop, it measured every watched box after each response to a size change, to name the one at fault. Browser tests began failing on any loop. The commit rejected measuring all the time in development because the cost on a long chat was unknown, yet recorded no cost for the 10-second version in the app.

## What happened

Four days later, a person reported that the window could go seconds without redrawing while being resized. The code pointed to this watcher: resizing raises loops routinely, each loop started another 10 seconds of measuring, and the measuring could make the browser redo its layout repeatedly.

A scripted resize of 32 steps, run twice in each condition, counted the layout measurements:

| Condition | Measurements |
| --- | --- |
| Before the fix, no loop beforehand | 1,124 and 1,140 |
| Before the fix, after a loop | 53,278 and 57,232 |
| After the fix, after a loop | 562 and 604 |

One installed build's log held 205 loops. Of the 17 that carried the watcher's data, 7 named a cause: boxes changing size because the window was being resized.

The watcher and the test check were removed that day. In its place, the app reports a loop only when one occurs in each of 10 seconds in a row.

## What we would do next time

- Ask what a person sees when an error occurs. The 309 errors did not say how many anyone would have noticed.
- Measure a diagnostic while its trigger is happening. This one made about 50 times as many measurements after a loop as without one.

## What this does not show

We never reproduced the freeze with a live mouse drag. That the watcher caused it is an inference from the code and the counts. The scripted runs set off a loop on purpose and counted measurements, so they do not show how long the window stalled.

Some loops did come from code we fixed, so the first belief had a basis. It was thinner than it looked, though: of the three earlier fixes first cited for it, only one mentions the loop error. The replacement report had never fired when it was added.

## Sources

- `790c40589`: records which code ran before a loop, and why the error was not ignored
- `4b40ef093`: the 309 errors, the 10 seconds of measuring, and the test check
- `8e6e9caaf`: removes the measuring from the app and blames it for the stall, with rounded counts from the scripted resize
- `38de7c12e`: removes the recording and the test check, with the 205 loops and the 7 named causes
- `22bc4e4c4`, `1045a46f0`, `a60dca31e`: the three earlier fixes; only the first mentions the loop error

The person's report, the counts in the table (the commit gives about 55,000 and about 600), the loop set off on purpose, and the 17 loops with data are recorded only in working notes from December 1.
