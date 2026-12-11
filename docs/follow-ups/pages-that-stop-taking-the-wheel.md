# Pages that stop taking the wheel

**Status:** open · **Check after:** 2027-01-08, or the next report of a page that will not scroll · **Last checked:** never

## What we're waiting to learn

A page tab or an HTML file's page on screen sometimes stops scrolling with the trackpad or mouse wheel, and starts again once something hides and shows it: switching the tab to another file, or opening and closing the feedback panel. One case came right after the page woke from sleep (`guest-sleep.ts`). Neither a page woken from sleep nor one resized while asleep reproduced it with wheel events sent through CDP, so it is unknown whether the wheel reaches the page late, reaches the window instead, or reaches nothing.

The commits that add this follow-up log three lines to find out. A person's own log analysis of seven freezes found each began right after the app hid and showed the page again (a wake from sleep, a spare page shown, a run of parks and shows), with clicks and keys still reaching the page and the main thread idle, which points at a stale picture more than lost input.

## The signal

In the main log, under `BrowserViewManager`:

- `wheel missed page targetId=… asleep=… opacity=… pointerEvents=… visibility=…` (warn): a wheel over a page's element landed in the app window's own document instead of the page. The window logs it at most once every 30 seconds a page. The container's styles say what the pool had set on it at that moment.
- `wheel moved nothing targetId=… scrollTop=<before>-><after> room=… framed=… visibility=… shown=… asleep=…` (warn): a vertical wheel the page got while shown left the box under the pointer where it was although it had room both ways, or the page ran no animation frame in the 250 ms after it, or its document was not visible. Checked at most once every 2 seconds a page. A page that takes the wheel for itself (a map, a canvas) logs it too, so read it beside the page's address.
- `first wheel after wake targetId=… after=<n>ms`: the first wheel a page woken from sleep got while still shown, and how long after the wake. A wake that is parked again before any wheel logs nothing.

## Where to look

The main log of a person's installed build that has run for a few weeks, and the logs a problem report about scrolling attaches. Search both patterns, and read the `guest shown`, `guest parked`, `guest asleep` and `guest awake` lines for the same target around each.

## What each answer means

- **`wheel missed page` with `opacity=1 pointerEvents=auto visibility=visible`:** Chromium's hit testing sent the wheel to the window although the page's element is shown and takes input, so the guest's hit-test region is stale. Look at what last changed the container (wake from `visibility: hidden`, a park and show) and force a fresh one when the page is shown, then record it as a finding.
- **`wheel missed page` with `pointerEvents=none`, `visibility=hidden` or an opacity under 1:** the pool left the page parked or asleep while its slot shows it. The bug is in `browser-pool.ts`'s show path.
- **`first wheel after wake` with a large `after` and no miss:** the wheel arrived, late. The page's process was slow to answer, which points at memory pressure rather than routing; compare the `Load` lines' free memory and swap.
- **`wheel moved nothing` with `framed=false` or `visibility=hidden`:** the page got the wheel but its renderer is not drawing: it still believes it is hidden or throttled after a wake. Look at `wakeGuest` in `guest-sleep.ts` and what tells the renderer it is visible again.
- **`wheel moved nothing` with `framed=true visibility=visible` and `scrollTop` unchanged:** the page gets the wheel and draws, yet its scroller does not move: the compositor's scroll state for the page is stale. Force a fresh one when the page is shown.
- **No `wheel moved nothing` during a reported freeze, with `first wheel after wake` or plain wheels logged:** the page scrolled while the window showed an old picture of it. The window's compositing of the guest is stale, not the page; look at what the show path changes on the container.
- **No line during a reported stuck page:** the wheel reached neither the window's document nor the page's main frame. Look for a frame or overlay taking it, and capture the next one in a dev build with input tracing.
- **No reports and no lines by the date:** close as not recurring and take both lines out.

## Result

Not yet checked.
