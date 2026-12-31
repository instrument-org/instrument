# Chats that stop scrolling

**Status:** open · **Check after:** 2027-01-27, or the next report of a chat that will not scroll · **Last checked:** never

## What we're waiting to learn

Why a chat on screen sometimes stops scrolling with the trackpad or mouse wheel. `feedback:s6s3bqlu4y53` (3.1.20, macOS) had it in a long chat full of pictures, on the left of a split with an HTML file and pictures on the right, on a computer low on memory while an agent browsed in another chat. Going to another chat and back brought it back, and clicks worked throughout. The log had no line about it, as nothing watched a chat's own scrolling.

It is not the loss described in [pages that stop taking the wheel](pages-that-stop-taking-the-wheel.md), where a page loading behind takes scrolls from the page on screen. In a dev build from before that fix, in a split scrolled every 7 ms by CDP wheels while an agent opened 10 pages and moved them to other sites 18 times, the page lost scrolls at 10 of 10 opens and the chat at none.

Nor did it come back in 3.1.20 itself, run from source on an Apple silicon Mac, in a chat of 160 turns showing 400 pictures of 3000 by 2000, in a split with a page and opened pictures. Ten rounds of 40 to 65 seconds sent 964 trackpad swipes with their phases and momentum, while the test pressed Scroll to latest, opened pictures and went to another chat and back. In seven of them macOS was at its memory warning level and an agent browsed in the other chat. All 25,646 wheels reached the chat. Three swipes stopped moving it partway, each as a chat was switched under the pointer: Chromium keeps a swipe on the chat it began in, and the next swipe worked. Not tried: a session of hours, critical memory pressure from macOS, a packaged build.

## The signal

In the main log, under `BrowserViewManager`:

- `wheel moved no chat scrollTop=… room=… wheels=… down=… scrolls=… mode=… overflow=… framed=… over=…` (warn): at least four wheels over a chat in 250 ms left it where it was, though it had room the way they turned (`chat-wheels.ts`). `down` is how far they turned, `scrolls` how many times the chat scrolled all the same, `mode` what its scroller was doing, `framed` whether the window drew a frame meanwhile, and `over` the window's element the wheels were aimed at when that was not the chat. Checked at most every 2 seconds and told at most once every 30. Left out: a table or code block that scrolls inside the chat, a menu or dialog over it, a zoom, a sideways swipe, and a swipe that began elsewhere.
- `wheel reached hidden page` (warn), described in the pages follow-up: a page out of sight took the wheel.

## Where to look

The main log a report about a chat's scrolling attaches, and that of an installed build that has run for a few weeks.

## What each answer means

- **`over=` names an element:** something stood over the chat. Find what left it there.
- **`scrolls` above 0:** the chat moved and was put back. Look at what `ScrollOwner` writes in that `mode`.
- **`scrolls=0`, `framed=true`, no `over`:** the chat heard the wheels and the browser did not scroll it. With `overflow=hidden`, find what set it; with `auto`, the compositor's scroll state for the chat is stale, so force a fresh one and record it as a finding.
- **`framed=false`:** the window had stopped drawing. Read the slow frame lines around it.
- **`wheel reached hidden page` at the time and no line for the chat:** Chromium sent the wheels to a page out of sight.
- **No line at all during a report:** the window never heard the wheels, or they came slower than four in 250 ms, as a notched mouse's can.
- **No reports and no lines by the date:** close as not recurring and take the line out.
