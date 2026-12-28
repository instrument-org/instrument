# We turned down a fix by reasoning about it, and shipped the same fix 20 days later

**Lesson:** When an option is turned down by argument alone, say that it was not tried, and try the cheap ones before accepting a workaround that only gives the problem more room.

**Covers:** 2026-11-30 to 2026-12-20

## What we believed

Some browser tests that take under two seconds were timing out at 15 seconds on our build servers, in about one run in five, and passing when retried.

We found out why. One process does two jobs: it compiles the code each test file needs, and it answers every command a test sends the browser, such as a click. When a test file needed the whole app window, compiling it held up everyone else's commands. We measured pauses of up to 3.4 seconds, 19 seconds in all.

One option was to compile the window's code as the test server starts. We turned it down in the commit message: it "moves the same blocking compile to the start, when the first files are already sending commands". That was a sensible argument from a correct diagnosis. The commit mentions no trial of it.

Instead we raised the time limit on the build servers from 15 seconds to 60. Two hours later, a second change made a run fail if any test passed only on a retry, so that flaky tests would be noticed.

## What happened

The longer limit left the pause where it was. By mid-December tests were reaching 60 seconds. Even in passing runs, some took 55 to 57 seconds, just under the limit.

From December 17 to 20, 33 of the 85 failed runs on the main branch had every browser test file passing, and were marked failed only because something had needed a retry. The commit that fixed the pause looked at the browser failures of that kind that week and found that each was a test timing out at 60 seconds while it waited.

On December 20 we added the setting we had turned down. With three test files run together on one computer, the first hover went from 23 to 25 seconds down to 2.3 to 2.6 seconds, over three runs. The commit does not mention that the same setting had been rejected in November.

## What we would do next time

- Try a setting that takes a few minutes to test before writing down why it will not work.
- Mark a rejection by what it rests on: "tried, no gain" or "not tried, because". People and agents read these lines later and treat them as settled.
- When a time limit is raised to get past a pause, check a few weeks later how close to the new limit the tests are running.

## What this does not show

- That the setting would have worked as well in November. The window's test setup had changed by December, and the argument may have been right about a different way of doing it.
- That it was never tried in November. The commit does not say so either way; we infer it from the silence.
- That the raised limit alone caused the failed runs. It took the second change too, which was relaxed on December 20, 19 minutes before the fix.
- How the build servers' timing changed. The commit lists that as not yet tested; the measurements are from one computer.

## Sources

- `68c28b82cd`: the diagnosis, the longer limit and the rejected option.
- `56834ffc8d`: failing a run when a test passes only on a retry.
- `f63c05a888`: the count of 33 in 85, and the relaxing of that rule.
- `c6bb9af8e2`: the setting added, with the measurements.
