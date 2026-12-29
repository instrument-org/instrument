# Whether main stays green enough when CI runs after a landing

**Status:** closed 2026-12-29: main was red 4% of hours, no break over 1.4 hours · **Check after:** 2026-12-30, after a week of landings that don't wait for CI · **Last checked:** 2026-12-29

## What we're waiting to learn

`scripts/land.sh` lands a change on the checks this computer runs, and CI (Linux, Windows, browser tests) runs after the push, with `scripts/land-checks.sh after-push` handing what it turned red to the session that landed it. `LAND_CI=1` runs CI first, and a release needs CI green on the commit it tags (the `monitored-release` skill). The bet is that breaks reaching main are few and short, and cost less than every landing waiting for CI. The Result below is what that wait cost and caught while every landing had it, from 1a2bbc8af (2026-12-18) on.

## The signal

- Main's red share: `gh run list --workflow ci.yml --branch main --event push --limit 500 --json conclusion,createdAt`, counting the hours from each finished run to the next as red when the first failed.
- How long each break lasts: from the first failed run to the next green one.
- What a landing takes: first `scripts/land.sh` to on main, in session transcripts.
- Which landings ran with `LAND_CI=1`: runs on `land/*` branches.

## Where to look

GitHub Actions for the repo, and session transcripts on the development Mac.

## What each answer means

- **Main red under 15% of hours and no break over two hours:** close it.
- **Main red more than that:** look at what broke it. Breaks from landings go back to waiting for CI by default (`ci_checks` in `scripts/land-checks.sh`); breaks from commits made in the primary checkout never had the wait, so it would not help them.
- **A platform bug reached a release:** the release check failed at its job; fix that rather than the landing.

## Result

Checked 2026-12-29, over the 188 finished runs on main since 2026-12-23 18:00 UTC, when landings stopped waiting for CI. Both bars are met, so landings go on without the wait.

- **Main's red share:** 5.5 of 148 hours (4%). 31 of the 188 runs failed, in 19 breaks.
- **How long each break lasted:** 1.4 hours at the longest (2026-12-24), 0.6 for the next, and 0.4 or less for the other 17.
- **`LAND_CI=1`:** 54 runs on `land/*` branches, 15 of them failed.
- **Not measured:** how long a landing takes from its first try to main, and whether a platform bug reached a release.

Checked 2026-12-23, over the landings since 2026-12-18.

- **Cost:** 132 landings spent 43 hours between their first CI run and reaching main: 13 in the last CI run, 9 in the queue and local checks after it, 22 in earlier tries and their fixes. First try to on main went from a median of 2.9 minutes (90th percentile 14) to 15.1 (45).
- **Caught:** of 16 refusals from 2026-12-20 to 12-23, 5 were failures the landing did not cause, 5 were ones the local checks also cover, and 6 were ones only CI shows. Five of those 6 were faults in tests; one was a real bug, on Windows.
- **Local refusals after a green run:** 15 of the 22 that could be read were packages main had gained and the worktree had not installed, each costing another CI run. agent-hooks 1.16 (27bd66497) installs them.
- **Main's red share** fell from 266 of 427 hours to 2 of 69, but not because of the wait alone: main stayed red for two days after it began and cleared with f63c05a88, which passes a browser test that passes on a retry, and 244 of the 444 commits after that reached main from the primary checkout without the wait.
