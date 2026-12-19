# Whether CI before landing keeps main green for what it costs a landing

**Status:** open · **Check after:** 2027-01-08, after three weeks of landings through it · **Last checked:** never

## What we're waiting to learn

`scripts/land.sh` runs CI on a change merged onto main before the change queues (`scripts/land-checks.sh ci`), and the change lands only when that run fails nothing main's last few runs did not. Before it, a landing's checks ran on the development Mac alone with no browser tests, so Linux, Windows and browser breaks reached main and showed up only in CI after the push. From 2026-12-01 to 12-17, 364 of 536 finished CI runs on main failed (68%), main was red 239 of 390 hours, and only 115 of 1,077 failed-test occurrences were one-run flakes; the rest stayed red until someone fixed them, for up to six days. In return a landing waits for a CI run, 8 to 15 minutes, outside the queue.

## The signal

- Main's red share: `gh run list --workflow ci.yml --branch main --event push --limit 500 --json conclusion,createdAt` per day, against the 68% above. Landings are only part of what reaches main: commits made in the primary checkout and pushed by hand skip the gate.
- What a landing waits: runs on `land/*` branches (`gh run list --workflow ci.yml --json headBranch,createdAt,updatedAt,conclusion` filtered to `land/`), their wall time and how many failed.
- How often the rerun of failed jobs saved a landing: `land/*` runs with `run_attempt` 2 that ended green.
- Whether a red main still traces to landings: for each run on main that turned a test red (`scripts/ci-state.ts main`), whether the commit came through `land.sh` (a `merge worktree-*` or branch entry in `git reflog main`) or a direct commit.

## Where to look

GitHub Actions for the repo, and `git reflog main` in the primary checkout on the development Mac.

## What each answer means

- **Main red far less, landings rarely stopped by flakes:** close it.
- **Main still red, mostly from direct commits:** put direct pushes of main through the same CI step, accepting that one red run holds back every session's commits behind it.
- **Main still red from landings:** look at what got through: a batch (branches CI checked one at a time), or main moving during the run.
- **Many landings stopped by a flake even after the rerun:** fix or delete those tests, as AGENTS.md's Tests section asks.

## Result
