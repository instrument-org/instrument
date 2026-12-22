# How often a discarded page is come back to, and how many tabs people keep

**Status:** open · **Check after:** 2027-01-12, after about three weeks on builds that leave discarded and sleeping pages alone when an agent's browser connects · **Last checked:** 2026-12-22

## What we're waiting to learn

Whether the clocks that discard hidden page tabs fit how people and agents use them, and what a memory budget would need to replace them. A page tab off screen is discarded after 6 hours once the person has seen it and 4 hours when only an agent opened it, and after 1 hour and 15 minutes while the system's memory is low or critical ([`page-lifetime.ts`](../../packages/workspace/src/machines/page-lifetime.ts), [Lifetime](../architecture/in-app-browser.md#lifetime)). The commits that log every discard and return, and add page tabs to the load line, collect the evidence. The replacement in view is a budget sized from memory: about a quarter of RAM for sleeping pages, the least valuable going first, with no clock at normal memory.

## The signal

Three main log lines:

- `page discarded targetId=<id> reason=<reason> level=<level> state=<state> seen=<bool> hiddenFor=<N>s pageTabs=<N> guests=<N> asleep=<N>`: one per page discarded. `reason` is `clock-seen` or `clock-unseen` (the 6 or 4 hour clock), `memory-low` (the shorter clock while memory was low or critical) or `memory-critical` (one page per critical reading).
- `page restored targetId=<id> reason=<reason> discardedFor=<N>s shown=<bool> pageTabs=<N> guests=<N> asleep=<N>`: a discarded page came back in the same run, `shown=true` when the person showed it and `shown=false` when an agent's command brought it back out of sight.
- The `load windows=… pageTabs=<N> guestsLive=<N> guestsAsleep=<N> …` line, scope `Load`: how many page tabs are open beside how many guests are live and asleep, with the app's memory.

Join `page discarded` and `page restored` on `targetId` to get the share of discards come back to, by reason, and how long after. A run that quits drops what it remembers of its discards, so a page come back to after a relaunch has no `page restored` line. No discard lines at all means nobody kept a page hidden past its clock.

## Where to look

The installed app's main log on the primary Mac, the laptop and the test hosts, and problem reports, which carry the main log's last lines.

## What each answer means

- **Few discards come back, and most that do come back within minutes:** the clocks are too short where they act; size the memory budget from the load line's `pageTabs` and `guestsAsleep` with the renderers' memory, and drop the normal-memory clocks for it.
- **Many `clock-seen` discards come back hours later:** people keep tabs as a place to return to, so a budget should keep seen pages long before unseen ones.
- **Mostly `memory-low` and `memory-critical` discards:** the machines run short often; read the load line's memory at those times before setting the budget's share of RAM.
- **`pageTabs` stays small (tens) everywhere:** a budget changes little; the clocks can stay.

## Result

Checked 2026-12-22 over the main logs of five people's computers, about two weeks for the two who use it most.

- **Low memory does most of it.** Of 312 discards, 257 were `memory-low` and 1 `memory-critical`; the 4 and 6 hour clocks made 54.
- **About a third come back.** 110 returns in the same run: 86 after a `memory-low` discard, 24 after a clock. On the computer with the most, 32 of 38 `memory-low` returns were the person showing the page, and half of the 38 came more than 77 minutes later. Few came back within ten minutes.
- **Agent returns are overstated.** On another, 34 of 43 `memory-low` returns were an agent's command, and half of the 43 came within 23 minutes. Builds before b10e04051 loaded discarded pages again whenever an agent's browser connected, so part of those were nobody asking for the page.
- **`pageTabs` is not small:** a median of 16 to 30 on the three busiest, at most 56.

So these computers run short of memory often, and a budget would decide most discards. What is left is how often an agent really comes back to a page, which only builds with that fix can show.

One data point for the memory budget, 2026-12-14, 3.1.1 on an Intel MacBook Pro (i7-8559U, 16 GB) with a VM taking much of its memory: an agent opened six sites (Wikipedia, GitHub, BBC, YouTube, Amazon, The New York Times) as page tabs, and the load line went from `renderersMB=386` to `1944` with `guestsLive=2 guestsAsleep=5`, about 270 MB a page. Free memory sat at 22 to 80 MB the whole time while macOS reported `memoryPressure=1` (normal), so the shorter low-memory clock would not have started there; a budget keyed to the system's pressure level would not have either.
