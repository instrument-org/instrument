# We ruled out two causes of a scrolling bug because a check that never ran stayed silent

**Lesson:** Before using a check's silence to rule something out, prove the check starts in the conditions you are reading about, because a check that never runs and one that finds nothing look the same.

**Covers:** 2026-12-11 to 2026-12-27

## What we believed

A web page in the app's browser sometimes stopped scrolling until something hid it and showed it again. Clicks and keys still reached it. We could not reproduce it, so on December 11 we added a check: when a person scrolls a page on screen, read its scroll position, read it again 250 milliseconds later, and log a warning if it had not moved or the page had stopped drawing.

A follow-up note said what each answer would mean, including what it would mean to see no warning at all.

We had tested the part that reads the page: run by hand, it recognized a page held in place and a page that scrolled. The commit said plainly that the path from a real scroll to the check had not been tested, because scrolling sent through our usual debugging tool never reached it.

On December 14 a person's report came with a log. Scrolling had reached the page once, 31 seconds after it was shown, and the warning was not there. We wrote that the page had moved and drawn, and that this ruled out a page that had stopped drawing and a stale scroll position. We then added more logging for the causes that were left.

## What happened

On December 27 we searched our code for diagnostics that could not report. This check was one.

It started only when a scroll event said where the pointer was and how far the wheel had turned. Electron, the framework the app is built on, passes on neither for a wheel, only the event's type and which modifier keys were down. The condition was never true, so the check had not run once in any build. Running the app confirmed it: 24 wheel events arrived at a page and all had just those fields.

The type definitions list both values as optional, and the code asked politely whether they were there. So nothing failed, and nothing warned that the answer was always no.

Both causes went back on the list. The check was rewritten to need neither value. In a development build it then logged one line for a page held in place, and none for a page that scrolled.

## What we would do next time

- Make the check report once, through the same path a real event takes, before relying on it. If the usual tool cannot send that event, find one that can.
- Treat a "not tested" line in a commit as a limit on what its log can prove. Ours named the gap three days before we relied on it.
- Where a check can decline to run, count how often it ran, or log that it started, so silence can be told from absence.

## What this does not show

- That either ruled-out cause is the real one. The bug's cause is still open for that report.
- That the wrong conclusion cost much. The logging added next was useful in its own right, and one different cause was found and fixed on December 15.
- That real scrolling with a trackpad behaves like the scrolling sent in the test. An earlier log line in the same place did record people's own wheels, so the events do arrive.

This is a second case of [a log line that could not appear](a-log-line-that-could-not-fire.md). There the gap was found before anyone drew a conclusion; here one had been drawn.

## Sources

- `699fcd617e`: the check, with what was and was not tested.
- `b673f97370`: the conclusion drawn from its silence, and the logging added next.
- `5df0359c98`: the different cause found on December 15.
- [The follow-up](../follow-ups/pages-that-stop-taking-the-wheel.md), which has the withdrawn conclusion and the builds affected.
