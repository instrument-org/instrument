# Whether the app's own windows or its pages grow renderer memory

**Status:** closed 2026-12-30: the log's climbs were mostly memory moving in and out of RAM, and the growth of a window as a long reply streams was about half one style rule, since removed · **Last checked:** 2026-12-30

## What we're waiting to learn

Renderer memory going from under a gigabyte to two within minutes of a launch could be the app window (a stream resent whole, a list held twice) or the pages beside it (a shopping site, the spare guest). The load line's `renderersMB` summed both, since Electron calls every renderer a `Tab`, so the log could not say which. The commit that adds `windowRenderersMB` to the line (`load-note.ts`) sums apart the renderers that draw one of the app's windows; `renderersMB` less that is the pages.

The RPC payload warnings ([rpc-payload-sizes.md](rpc-payload-sizes.md)) already name a procedure resending a large answer to a window. The same change stops every app row's menu reading the whole app directory, which a side panel's rows mounting again resent near a megabyte at a time.

## The signal

The `(Load)` line, which logs when what the windows draw changes, a minute apart at most, and after a main-thread stall: `renderersMB=<R> windowRenderersMB=<W>`. `W` is the app's windows; `R - W` is pages and spare guests, read beside `guestsLive` on the same line. Both are the memory in RAM at that moment, which macOS lowers by compressing a window that sits idle and raises again when it is used. Only `mainFootprintMB` is a true size, and it covers the main process alone.

## Where to look

The installed app's main log on the primary Mac and on the test hosts, and problem reports, which carry the main log's last lines.

## What each answer means

- **`W` climbs by hundreds of megabytes over a few lines while `guestsLive` holds:** either the window came back into RAM or it grew. `mainMB` climbing in the same lines while `mainFootprintMB` stays put says it came back. Otherwise read the `RPC payload` warnings from the same minutes for a procedure resending, then take a heap snapshot of the window on a disposable instance with the same workspace size.
- **`R - W` climbs with `guestsLive`:** pages, not the app. Page discards and sleep ([page-discards-and-returns.md](page-discards-and-returns.md)) are where to look.
- **`W` stays under a gigabyte on large workspaces:** close this as not recurring.
- **No line in the minutes that matter:** the line only logs when counts change or the main thread stalls, so memory growing with nothing else moving goes unlogged; then add a memory-only trigger past a growth threshold.

## Result

One Mac in daily use, 2026-12-09 to 2026-12-24, 2,405 lines: the app windows' median is 540 MB, the 95th percentile 1,350 MB, the highest 2,262 MB. With one window and the same live pages it gained 300 MB or more within a few readings 54 times, then gave it back, as from 1,335 MB to 211 MB in two minutes.

Most of that is memory coming back into RAM. In 94 such climbs from 2026-12-22 on, the window gained 354 MB at the median and the main process 134 MB, while the main process's true size gained 17 MB. A window the log would have put at 45 MB had a true size of 171 MB.

A disposable instance on a 16 GB Intel Mac, with a copy of a workspace in daily use and 143 tabs open, measured 2026-12-30. `W` is the window's renderer and heap its JavaScript part, both in MB:

| After | Whole app | `W` | Heap |
| --- | --- | --- | --- |
| Opening, one minute idle | 663 to 686 | 153 | 55 |
| Apps, History and Settings | 1,267 | 362 | 84 |
| The command menu five times | | 463 | 90 |
| 20 chats, one after another | | 419 | 104 |
| Back on a new tab | 1,047 | 338 | 105 |

The heap grew by 50 MB while the renderer grew by 185 to 310, so most of what comes and goes is outside JavaScript: styles, layout and pictures of what was drawn. The heap snapshot (146 MB) has no one large holder: code, images and page elements, with 13,179 detached nodes. Changing chats leaves about 9 MB of garbage each time, without a stall. Nothing here came near a gigabyte.

Open web pages did not add to `W`: it stayed at 146 to 164 MB with 1, 5, 10 and 20 plain test pages, while their own renderers went 51, 166, 299 and 566 MB (about 27 each) and the GPU process 252, 305, 384 and 464.

### Replies streaming in

The same Mac with a made-up workspace and scripted replies, true sizes. Four long replies at once took the window from 149 to 964 MB in under two minutes, with the heap at 60 to 115 MB. One long reply took it from 154 to 826 MB, of which 578 MB was Chromium's own style objects waiting to be collected. A forced collection brought it to 247 MB.

Each few words restyled the whole reply so far, 3,000 to 10,000 elements, because of `:has()` rules. Adding a word to a reply of about 4,000 elements took 163 to 188 ms with every rule in place and under 1 ms with the 170 `:has()` rules off. With each rule tried alone, `gray-but-dots` took 161 ms, the next two 13 to 15 ms and the rest 5 to 8 ms. It was used only on the side panel, but it ended in `> :not(...)`, which nearly every element matches. One long reply, streamed three ways:

| Rules in place | Frames a second | Style work, share of a core | Window's peak | After it ended |
| --- | --- | --- | --- | --- |
| All | 13, falling to 4 | 77 to 104% | 813 MB | 274 MB |
| All but `gray-but-dots` | 53 to 69 | 10 to 12% | 474 MB | 221 MB |
| No `:has()` rules | 54 to 70 | 7% | 502 MB | 235 MB |

`gray-but-dots` was newer than the readings from daily use above, so it explains none of them. It is gone, and the next two are rewritten: a word restyles 14 elements in 1.5 ms, from 7,645 in 120 ms. [Where animations lost their frames](../findings/where-animations-lost-their-frames.md#selectors-and-properties-that-restyle-far-more-than-they-look-like) has the shape to avoid and what checks for it.
