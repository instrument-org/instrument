# Whether a landing can run only the tests nearest its change

**Status:** open · **Check after:** 2027-01-14, after two weeks of landings with the limit · **Last checked:** never

## What we're waiting to learn

A landing ran every test its change reached through imports, and what a change reaches keeps growing: over 182 landings to 2026-12-31 the median was 458 test files and the 90th percentile 1,531, of 2,300 that are not browser tests. Cutting one import at a time held only until the next one was added. The workspace package's test setup was cut down on 2026-11-25 and again on 2026-12-08, and by 2026-12-31 it loaded 327 source files, a change to any of which reached every test in the package. So a landing now runs at most `RELATED_TESTS_LIMIT` of them, the nearest by import distance (`scripts/nearest-tests.ts`), and CI runs every test after the push. The question: do landings get faster without main being red more?

## The signal

- **Main's red share:** `gh run list --workflow ci.yml --branch main --event push --limit 500 --json conclusion,createdAt`, counting the hours from each finished run to the next as red when the first failed. It was 4% in the week to 2026-12-29 ([landing-ci](landing-ci.md)).
- **How long a landing's checks take:** in `.git/check-slots/log`, from a `land took` line to the `land-checks pass` line after it. The median was 275 s on 2026-12-31.
- **What the limit let through:** failures CI found on main in a node or dom test that the landing's change reaches and that was not among the nearest. A landing that left tests out printed `land: this change reaches <n> test files; running the <n> nearest it`.
- **`land: could not tell which tests are nearest the change`** in a landing's output: the order could not be worked out, most likely after a Vite upgrade moved Rolldown's `scan`, and the landing ran every related test.

## Where to look

GitHub Actions for the repo, and the log above and session transcripts on the development Mac.

## What each answer means

- **Main red under 15% of hours, and rounds clearly shorter:** close it, and keep the limit.
- **Main red more, from tests the limit left out:** raise `RELATED_TESTS_LIMIT` in `scripts/land-checks.sh` to where most of them would have run. Don't remove it: without one, the count grows back.
- **Rounds no shorter:** the tests were not the cost. Look at which other step of `scripts/land-checks.sh` takes longest.
