# We waited three weeks on a warning the installed app could not write

**Lesson:** Before treating a missing log line as good news, make that line appear once on purpose in the build and the log where you will be looking for it.

**Covers:** 2026-11-28 to 2026-12-24

## What we believed

On a test Mac, a preview build once sent the first message of a new chat and got an answer, but its tab kept showing the New Tab page. Eight tries in a development build never reproduced it. One path in the code could fail without saying anything, so on 2026-11-28 we added a warning there and a follow-up, a dated note about evidence to check later.

The follow-up said to look in several logs, including that of the packaged app, the build people install. If there was no warning and no report of the problem by 2026-12-19, it was to be closed as "not seen again". Waiting was reasonable for a bug seen once, and a unit test showed that the code called the logger. The commit said the change had never been run in the app.

On 2026-12-16 we added another log line summarizing when the app's window was slow to draw and which scripts were responsible. In a development run it named both scripts we had slowed on purpose. The commit listed the packaged build as untested, noting only that names would differ there.

## What happened

Two days later, all 104 of that day's 104 slow-drawing lines from the installed app reported zero script time and named no scripts. The browser engine names scripts only for pages served over http or https. The packaged app's are not.

That prompted a check of the other diagnostics on 2026-12-18, one day before the stuck-tab check was due. The app's window passed its explicit warnings and errors to the log only in development. The installed app's log had none in about 137,000 lines covering about eleven weeks. (Uncaught errors arrived by another route.) The stuck-tab warning could never have appeared there, yet its absence would have counted toward closing the follow-up. A comment on the function that passed warnings along already said it was for development only when we added ours.

Version 3.1.7, tagged that day, writes the window's warnings to the log, and its slow-drawing line says when scripts cannot be named. When the follow-up was checked on 2026-12-24, 26 days after the warning was added, only the six days since 3.1.7 counted, so it stayed open.

## What we would do next time

- Trigger a new warning or counter once in a packaged build, and find it in that build's log, before relying on its absence.
- Write in the follow-up which version can first record the signal, and count only the time since then.
- When a field has the same value on every line, check the measurement before believing the value.

## What this does not show

No wrong conclusion was drawn, because the gap was found first. We do not know whether the stuck tab happened again during those three weeks, and its cause was never confirmed. Only a macOS log was read. The two commits that fixed the logging also list the packaged build as untested, and no source below records the stuck-tab warning being triggered in one since.

## Sources

- `724556abfa`: the stuck-tab warning and the first text of its follow-up
- `b64cec7e4d`: the slow-drawing line and its development check
- `ac9eb4d60f`: the 104 lines and why scripts went unnamed
- `526e0c9070`: window warnings and errors written to the packaged app's log
- `c258d74bae`: the follow-up's result on 2026-12-24
- [The plan that records the check of every diagnostic](../plans/diagnostics-in-the-packaged-app.md)
- [The stuck-tab follow-up](../follow-ups/new-tab-stays-after-first-send.md)

## Later

**2026-12-27:** [A check that never ran](a-check-that-never-ran.md) is a second case, in which a conclusion had been drawn from the silence.
