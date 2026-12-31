# Whether the app's own windows or its pages grow renderer memory

**Status:** open: one window passed a gigabyte on 10 of 16 days and gave the memory back; opening chats, tabs and dialogs does not reproduce it · **Check after:** when a window has been measured while several long replies stream in · **Last checked:** 2026-12-30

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

A disposable instance on a 16 GB Intel Mac, with a copy of a workspace in daily use and 143 tabs open, measured 2026-12-30. `W` is the window's renderer and heap its JavaScript part, both in MB:

| After | Whole app | `W` | Heap |
| --- | --- | --- | --- |
| Opening, one minute idle | 663 to 686 | 153 | 55 |
| Apps, History and Settings | 1,267 | 362 | 84 |
| The command menu five times | | 463 | 90 |
| 20 chats, one after another | | 419 | 104 |
| Back on a new tab | 1,047 | 338 | 105 |

The heap grew by 50 MB while the renderer grew by 185 to 310, so most of what comes and goes is outside JavaScript: styles, layout and pictures of what was drawn. The heap snapshot (146 MB) has no one large holder: code, images and page elements, with 13,179 detached nodes. Changing chats leaves about 9 MB of garbage each time, without a stall. Nothing here came near a gigabyte, so the climbs in daily use need something this run left out, and streaming replies are the first to try.

Open web pages did not add to `W`: it stayed at 146 to 164 MB with 1, 5, 10 and 20 plain test pages, while their own renderers went 51, 166, 299 and 566 MB (about 27 each) and the GPU process 252, 305, 384 and 464.
