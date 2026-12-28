# We corrected for the app's zoom for six months before rechecking why it zoomed that way

**Lesson:** When a known kind of bug keeps returning in unrelated places, and libraries need patches to live with a choice of ours, recheck the reason for that choice before fixing the next case.

**Covers:** 2026-06-30 to 2026-12-26.

## What we believed

Zooming the app should resize its own interface and leave the web pages open inside it alone. The browser engine the app is built on can zoom a whole window, but that also resizes the pages inside it.

So on June 30 we stopped using the engine's zoom and scaled the interface with a style rule, CSS `zoom`. A comment in the code gives this reason, and it was a real one: when we came back to it in December, a window's zoom was still copied onto every page in it.

## What happened

Under CSS `zoom`, the engine measures in two units. Positions on screen use one, and scroll distances and style lengths use the other. They agree at 100%, so code that mixes them is wrong only at other sizes.

We understood this early. By July 22 we had written down the cause and how to search for it. Corrections kept coming: notifications in August, a scrollbar on December 19, an audit of the whole app on December 22, and four more libraries on December 24. At 125%, a search for slide 50 of 60 had landed on slide 37, and a video's volume control had opened 150 pixels from its button. By then we carried patches to five libraries for this alone, and 71 source files, not counting tests, read the app's zoom or converted for it.

What reopened the question was a comparison with six open source projects, recorded only in working notes. Five used the engine's zoom, and the sixth had no comparable desktop app. So we went back to our reason for avoiding it, and a small test showed a way around it: the engine can keep each web page's zoom separate from the window's.

We switched on December 26. The app's own corrections came out that day, and so did the five patches, in a commit that deleted 503 lines, tests included.

## What we would do next time

When we patch a library to live with one of our own choices, test again whether the reason for that choice still holds. Our July note explained how to find the bugs and did not ask whether to keep the zoom method.

Write the reason beside the choice, as the June comment did. It gave us a specific claim to test.

## What this does not show

- That June's choice was wrong then. We have no record of whether separate zooms were considered or would have worked, so we cannot say we could have switched sooner.
- That the replacement is settled. This was written a day after the switch, and Linux had not been tested. The new method needed its own fixes the same day: at 150%, one frame was drawn at the wrong size in 3 of 4 recorded launches on macOS, and in 0 of 6 after the fix.

## Sources

- `dd35c43c0d`: the move to CSS `zoom`, with the reason in its comments.
- `fac2d5341c`: the cause and the search written down.
- `1a314724d5^`, the commit before the switch: the 71 files are those under `apps/studio/src`, tests left out, that `git grep -lE 'currentCSSZoom|zoomAtom|--app-zoom|--content-zoom|[aA]ppZoom|use-app-zoom'` finds there.
- `f0fdff4bf5`, `15c3e9061d`, `e2b9ca848d`, `ab11352b8a`: corrections from August to December 24.
- `1a314724d5`: the switch to the engine's zoom, with what was tested and rejected.
- `fe00e7ba35`: the five patches removed. `b33e21c926`, `87d8742df6`: the app's own corrections removed.
- `b13aaadf34`, `9be4c1ca4d`: fixes the new method needed.
- [CSS zoom: mixing two kinds of pixels](../findings/css-zoom-rect-vs-layout-px.md) and [page px and window px](../architecture/responsive-layout.md#page-px-and-window-px).
- The comparison with other apps and the small test were done alongside this work and are not in a commit.
