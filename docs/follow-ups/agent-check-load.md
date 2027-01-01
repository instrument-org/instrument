# Whether queued landings and capped Stop checks keep the machine usable

**Status:** closed 2026-12-20: the caps cost almost nothing · **Check after:** 2026-12-03, after a week of many sessions working at once · **Last checked:** 2026-12-19

## What we're waiting to learn

With a dozen or more agent sessions at work, the development machine sat near a load of 30 on 18 cores. Three worktrees were running `scripts/land.sh` onto the same branch together, each with the full checks (types, type-aware lint, knip, related tests). Every landing that moved the target sent the others back through their checks, and every session's Stop hook ran type-aware oxlint, knip and vitest with nothing bounding how many did so at once. The commit that adds `scripts/check-slots.sh` queues landings one at a time and lets two sessions' Stop checks run at once, across every checkout and worktree. The questions: does the machine stay responsive, and do the waits cost more than they save?

## The signal

`.git/check-slots/log` in the primary checkout gets one line per slot taken or given up: `<time> <name> took|gave-up <seconds waited>`, `<name>` being `land` or `stop-checks`. Its `land-checks` lines are [landing-batches](landing-batches.md)'s.

- `stop-checks gave-up` lines: a session waited 7 minutes and skipped its checks, which its next Stop picks up.
- `took` lines with long waits: how long landings and turns are held up.
- Load average during a busy stretch (`uptime`), against the baseline of 25 to 33 on 18 cores.

`.git/stop-timings.log` in the same folder gets one line per checkout per Stop from the shared format hook: the ledger id, the event, the file count, each step's milliseconds (`regenerate`, `oxfmt`, `oxlint`, `knip`, `tests`, `turn-end`, `typos`, the last beside knip and the tests), the total, and `cut=1` when the related tests hit their 60-second deadline and `passed-alone=<n>` for tests that failed and then passed by themselves. Turn ends that edited something went from a 7s median and 23s 90th percentile on 11-26 to 14s and 62s on 11-29, so this log says which step grew.

- One step that dominates the slow lines: that step is the fix, whatever the slots do.
- Every step slower together during busy stretches: the machine is the limit, and the cap of two is worth lowering.
- `cut=1` often: related tests are being dropped, so failures reach landing instead of the turn.

No `gave-up` lines and waits mostly under a minute means the caps cost little.

## Where to look

The log above on the development Mac, and `uptime` or Activity Monitor while several sessions are working.

## What each answer means

- **Load well below core count, few long waits:** close it.
- **Load still near or above core count:** the remaining load is elsewhere (dev servers, evals, Electron launches, git polling across worktrees). Sample `ps -Ao pcpu,args -r` while it happens and pick the next cap.
- **Frequent `stop-checks gave-up`, or Stop waits over a few minutes:** two slots is too few for the work. Try three, or make the per-session process pool in agent-hooks smaller so each slot costs less.
- **Landings queued for many minutes:** the checks per landing are the cost. Look at which step takes longest in a landing's output before changing the queue.

## Result

Checked 2026-12-19 from the agent-hooks logs on a Mac in daily use. 12,866 Stop-check slots were taken and none given up; 12 waits lasted a minute or more, the longest 153 s. Turn ends with edits took a median of 14 s and 62 s at the 90th percentile over the last week. The slowest step is related tests (about 57 s at the 90th percentile), which hit the 60 s cutoff in 8% of turns; that is a question about the tests step, not the caps, and gets its own follow-up if it matters.
