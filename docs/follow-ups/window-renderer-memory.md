# Whether the app's own windows or its pages grow renderer memory

**Status:** open: one window passed a gigabyte on 10 of 16 days and gave the memory back · **Check after:** when a heap snapshot has been taken on a disposable instance with a large workspace · **Last checked:** 2026-12-24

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

## Result

One Mac in daily use, 2026-12-09 to 2026-12-24, 2,405 lines: the app windows' median is 540 MB, the 95th percentile 1,350 MB, the highest 2,262 MB. Most readings over a gigabyte had several windows open, but one window alone passed it on 10 days. With one window and the same live pages it gained 300 MB or more within a few readings 54 times, then gave it back, as from 1,335 MB to 211 MB in two minutes. That is churn rather than a steady leak.

Of 11 `RPC payload` warnings, two fell near such a reading: `history.live.recent`, and `workspace.chats.live.tasks`, which sent a window 10 MB in a minute, 18 seconds before a reading of 1,073 MB. Whether that caused the climb is not shown, so the snapshot starts there.
