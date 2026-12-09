# Whether the app's own windows or its pages grow renderer memory

**Status:** open · **Check after:** 2026-12-22, after two weeks on a beta whose load line carries `windowRenderersMB` · **Last checked:** never

## What we're waiting to learn

Renderer memory going from under a gigabyte to two within minutes of a launch could be the app window (a stream resent whole, a list held twice) or the pages beside it (a shopping site, the spare guest). The load line's `renderersMB` summed both, since Electron calls every renderer a `Tab`, so the log could not say which. The commit that adds `windowRenderersMB` to the line (`load-note.ts`) sums apart the renderers that draw one of the app's windows; `renderersMB` less that is the pages.

The RPC payload warnings ([rpc-payload-sizes.md](rpc-payload-sizes.md)) already name a procedure resending a large answer to a window. The same change stops every app row's menu reading the whole app directory, which a side panel's rows mounting again resent near a megabyte at a time.

## The signal

The `(Load)` line, which logs when what the windows draw changes, a minute apart at most, and after a main-thread stall: `renderersMB=<R> windowRenderersMB=<W>`. `W` is the app's windows; `R - W` is pages and spare guests, read beside `guestsLive` on the same line.

## Where to look

The installed app's main log on the primary Mac and on the test hosts, and problem reports, which carry the main log's last lines.

## What each answer means

- **`W` climbs by hundreds of megabytes over a few lines while `guestsLive` holds:** the app window holds or churns more than it should. Read the `RPC payload` warnings from the same minutes for a procedure resending, then take a heap snapshot of the window on a disposable instance with the same workspace size.
- **`R - W` climbs with `guestsLive`:** pages, not the app. Page discards and sleep ([page-discards-and-returns.md](page-discards-and-returns.md)) are where to look.
- **`W` stays under a gigabyte on large workspaces:** close this as not recurring.
- **No line in the minutes that matter:** the line only logs when counts change or the main thread stalls, so memory growing with nothing else moving goes unlogged; then add a memory-only trigger past a growth threshold.
