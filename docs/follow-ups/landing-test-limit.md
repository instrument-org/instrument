# Whether landings can leave the tests to CI

**Status:** open · **Check after:** 2027-01-14, after two weeks of landings with the limit · **Last checked:** never

## What we're waiting to learn

A landing ran every test its change reached through imports, and what a change reaches keeps growing: over 182 landings to 2026-12-31 the median was 458 test files and the 90th percentile 1,531, of 2,300 that are not browser tests. Cutting one import at a time held only until the next one was added. The workspace package's test setup was cut down on 2026-11-25 and again on 2026-12-08, and by 2026-12-31 it loaded 327 source files, a change to any of which reached every test in the package. So a landing now runs at most `RELATED_TESTS_LIMIT` of them, the nearest by import distance (`scripts/nearest-tests.ts`), and CI runs every test after the push. With a landing waiting 20 minutes or more for its turn on a busy Mac, landings then stopped running tests and Studio's startup build at all, unless `LAND_TESTS=1` asks for them, where the limit still applies. Over 56 landing runs in the three days before, types stopped 3, lint 3, unused code 1, a conflict 1 and tests 1. The question: does main stay green enough, and does anything broken reach a release?

## The signal

- **Main's red share:** `gh run list --workflow ci.yml --branch main --event push --limit 500 --json conclusion,createdAt`, counting the hours from each finished run to the next as red when the first failed. It was 4% in the week to 2026-12-29 ([landing-ci](landing-ci.md)).
- **How long a landing's checks take:** in `.git/check-slots/log`, from a `land took` line to the `land-checks pass` line after it. The median was 275 s on 2026-12-31.
- **What landings let through:** failures CI found on main in a node or dom test or the startup build, and how long each took to fix.
- **What CI can't find:** failures in tests only a Mac runs (`rg -l darwin -g '*.test.ts*'`), since CI has no Mac. Run them on main and count what fails.
- **`land: could not tell which tests are nearest the change`** in a landing's output: the order could not be worked out, most likely after a Vite upgrade moved Rolldown's `scan`, and the landing ran every related test.

## Where to look

GitHub Actions for the repo, and the log above and session transcripts on the development Mac.

## What each answer means

- **Main red under 15% of hours, and no release broken by a missed test:** close it, and leave the tests to CI.
- **Main red more:** make `LAND_TESTS=1` the default in `scripts/land-checks.sh`, keeping `RELATED_TESTS_LIMIT`, since without a limit the count grows back.
- **Mac-only tests failing on main:** give them a run of their own, on a Mac in CI or before a release.
- **Rounds no shorter:** the tests were not the cost. Look at which other step of `scripts/land-checks.sh` takes longest.
