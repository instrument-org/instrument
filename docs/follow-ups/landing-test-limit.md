# Whether main holds up when sessions choose their own checks

**Status:** open · **Check after:** 2027-01-14, after two weeks of landings · **Last checked:** never

## What we're waiting to learn

A landing runs no checks: the session picks what to run on its change beforehand, and CI runs everything after the push ([the decision](../decisions/2026-12-31-a-session-chooses-what-to-check-before-landing.md)). Two questions: does main stay green enough, with nothing broken reaching a release, and do the checks work as a toolkit: which ones do sessions reach for, and what do they need that isn't there?

## The signal

- **Main's red share:** `gh run list --workflow ci.yml --branch main --event push --limit 500 --json conclusion,createdAt`, counting the hours from each finished run to the next as red when the first failed. It was 4% in the week to 2026-12-29 ([landing-ci](landing-ci.md)).
- **How long a landing waits:** the seconds in the `land took` lines of `.git/check-slots/log`. Over the day to 2026-12-31 the median was 162 and the 90th percentile 1,386.
- **What landings let through:** failures CI found on main in any check, how long each took to fix, and whether the session that landed it had run that check.
- **Which checks sessions reach for:** the `session-check` lines of the same log (branch, check, outcome, seconds), beside the branches that landed (`git reflog main`, `merge <branch>: Fast-forward`). Count landings with no check at all as well as the use of each one. For each failure CI finds in a browser test, say whether its session ran `browser`, and whether the check would have picked that test.
- **What sessions lacked:** in the transcripts of sessions that landed, the checks they wrote by hand, ran some other way or gave up on, and what they said a check couldn't tell them.
- **What CI can't find:** failures in tests only a Mac runs (`rg -l darwin -g '*.test.ts*'`), since CI has no Mac. Run them on main and count what fails.

## Where to look

GitHub Actions for the repo, and the log above and session transcripts on the development Mac.

## What each answer means

- **Main red under 15% of hours, and no release broken by a skipped check:** close it.
- **Sessions doing by hand what a tool could:** add that tool to `scripts/land-checks.sh`, optional like the rest, and drop or merge a check nobody runs.
- **Main red more, from checks sessions skipped:** say in `AGENTS.md` which changes need which check. Only a kind of break they keep missing is worth a check every landing runs.
- **Main red more, from changes that passed apart:** suggest `LAND_CI=1` for the kind of change that does it.
- **Mac-only tests failing at a release:** give them a run of their own on a Mac, each night or after a push.
