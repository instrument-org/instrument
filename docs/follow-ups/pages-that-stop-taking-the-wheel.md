# Pages that stop taking the wheel

**Status:** open · **Check after:** 2027-01-08, or the next report of a page that will not scroll · **Last checked:** 2026-12-14

## What we're waiting to learn

A page tab or an HTML file's page on screen sometimes stops scrolling with the trackpad or mouse wheel, and starts again once something hides and shows it: switching the tab to another file, or opening and closing the feedback panel. One case came right after the page woke from sleep (`guest-sleep.ts`). Neither a page woken from sleep nor one resized while asleep reproduced it with wheel events sent through CDP, so it is unknown whether the wheel reaches the page late, reaches the window instead, or reaches nothing.

The commits that add this follow-up log three lines to find out. A person's own log analysis of seven freezes found each began right after the app hid and showed the page again (a wake from sleep, a spare page shown, a run of parks and shows), with clicks and keys still reaching the page and the main thread idle, which points at a stale picture more than lost input.

## The signal

In the main log, under `BrowserViewManager`:

- `wheel missed page targetId=… asleep=… opacity=… pointerEvents=… visibility=…` (warn): a wheel over a page's element landed in the app window's own document instead of the page. The window logs it at most once every 30 seconds a page. The container's styles say what the pool had set on it at that moment.
- `wheel moved nothing targetId=… scrollTop=<before>-><after> room=… framed=… visibility=… shown=… asleep=…` (warn): a vertical wheel the page got while shown left the box under the pointer where it was although it had room both ways, or the page ran no animation frame in the 250 ms after it, or its document was not visible. Checked at most once every 2 seconds a page. A page that takes the wheel for itself (a map, a canvas) logs it too, so read it beside the page's address.
- `wheel missed page … over=<element>`: the same, for a wheel aimed at another of the window's elements inside a shown page's box (not a menu, dialog or popover), named by tag, id and classes.
- `wheel reached hidden page targetId=… asleep=… spare=… parkedFor=…` (warn): a wheel of the person's reached a page no slot shows, so Chromium sent it to a page other than the one on screen. At most once every 30 seconds a page.
- `guest shown … pid=<n>` and `spare guest idle … pid=<n>`: the page's renderer process; a claimed spare shown with a pid other than its idle one changed process on its first page.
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
- **`wheel reached hidden page` during a reported freeze:** Chromium's routing still points at a parked, asleep or spare page; look at what last moved that page's container away from the slot, and at the shown page's pid against its idle one.
- **No line during a reported stuck page:** the wheel reached neither the window's document nor the page's main frame. Look for a frame or overlay taking it, and capture the next one in a dev build with input tracing.
- **No reports and no lines by the date:** close as not recurring and take both lines out.

## Result

2026-12-14, `feedback:i7tyv5veupgn` (3.1.0-beta.2): an HTML file's page, a claimed spare that slept before its first show, was shown for 13 s, parked, slept, and shown again 2 s later; no wheel reached it for 31 s, then one did, and the page moved and drew (no `wheel moved nothing`), with no `wheel missed page` either. That rules out a renderer not drawing and stale scroll state, and leaves wheels going to a hidden page, to a window element over the page, or to a frame in it, which the lines above it were added to tell apart. 2026-12-13 in the same log, another HTML file's claimed spare logged `wheel missed page` with the page fully shown (`opacity=1 pointerEvents=auto visibility=visible`) 38 s after it was shown, while keys reached it. The same person then hit it on a web page tab (not an HTML file), and resizing the pane brought the wheel back; a resize, like a hide and show, sends the page new geometry, so whatever routes the wheel goes stale until the page's geometry changes. Wheels sent through CDP over 26 scripted sequences (switches, sleeps, spare swaps, wheels in flight while parking, up to six hidden pages stacked) never stuck, so the stale state may need real trackpad wheels, which carry gesture phases CDP's do not. Real wheels did not stick either, on a release build in a macOS VM with input posted through the system's event path: about 450 probes with trackpad gestures (phases and momentum, some flung just before a tab group switch or a link opened a page) and 250 with mouse-wheel notches, group switches returning after 0 to 8 s, link opens claiming a spare, 8 tab groups left hidden 6 and 10 minutes before each was shown, and an agent browsing in hidden tabs throughout. A scroll in the first 150 ms after a link opened a page sometimes missed, and the next one a second later moved it. Not yet tried: splits, pages hidden for hours, more than one window.
