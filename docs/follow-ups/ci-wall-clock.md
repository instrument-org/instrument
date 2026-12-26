# Whether CI stays near four minutes a run

**Status:** open: about six minutes a run, because every shard grew · **Check after:** 2027-01-15 · **Last checked:** 2026-12-24

## What we're waiting to learn

381e8c05d (#187) split the unit suites into four Linux and four Windows shards, each on its own runner. Its branch runs measured a PR going from about 14.5 minutes to 5.5. Suites only grow, and a job that falls out of balance or a cache that stops hitting takes the time back without anyone choosing to. The question is whether a run stays near today's time, and which job sets it when it doesn't.

## The signal

For the CI workflow's completed first attempts (`run_attempt` 1, success or failure, no cancels), the run's time from `run_started_at` to `updated_at`, by event (push, pull request): median, p75 and p90. For the last 25 runs, each job's median and maximum, from the run's jobs `started_at` to `completed_at`. The slowest job's median is what the run's median follows.

The baseline on 2026-11-10, from 64 runs since 11-07:

| Runs | Median | p75 | p90 |
| --- | --- | --- | --- |
| Push to main | 4.4 min | 4.7 min | 5.8 min |
| Pull request | 4.1 min | 4.5 min | 4.7 min |
| Before #187 (10-20 to 11-02), push | 14.8 min | 17.9 min | 23.1 min |
| Before #187 (10-20 to 11-02), pull request | 14.2 min | 15.4 min | 15.9 min |

Job medians over the last 25 runs: Browser Tests 4.0 min (max 5.3), the eight test shards 2.6 to 3.3 min (max 4.8), Check 1.7 min. Browser Tests sets the run's time. Every run over 8 minutes since #187 was Browser Tests taking 12 to 18 minutes, all on 11-05 and 11-06, none since.

## Where to look

The GitHub Actions API for this repo's CI workflow: `actions/workflows/ci.yml/runs` filtered by `created`, and each run's `jobs`. Each test shard's log also prints what every suite took and whether it came from Turbo's cache, in the step after the tests.

## What each answer means

- **Medians within a minute of the baseline:** close it.
- **The run's median above 6 minutes with one test shard well above the others:** the shards are out of balance. Read that shard's suite times and move to more shards for that platform, or split the slow file.
- **Every shard slower about evenly:** the suites grew, or the cache stopped hitting. Compare the shards' cache lines with a run from the baseline week before changing the layout.
- **Browser Tests above 6 minutes, or 12-minute runs back:** Browser Tests is the job to split or speed up next; read one slow run's log to see where its time went first.

## Result

2026-12-07: Browser Tests had grown to 9.5 to 10 minutes of test run on one runner (154 files) and set every run's time; the test shards were 3 to 6 minutes, Check about 3. Per the last bullet above, it is now three shards. Branch runs: 3.3 to 5.7 minutes a shard, so a run's time is set by the slowest of the browser and Linux test shards again. Main had no green run from 12-02 to 12-07, so its medians were read from failed runs. Next check: the medians on main against the 2026-11-10 baseline, and whether Linux shard 2, the slowest of the four at 4 to 6 minutes, now sets the run's time.

2026-12-16: Browser Tests set the run's time again, at 3.8, 5.1 and 6.6 minutes for the three shards. Vitest deals files to shards by the hash of their path, and shard 2 had drawn four of the five slowest, 43% of the project's test time. Replaying that run's file times gave a slowest shard of 566 s with three shards, 467 s with four and 348 s with five, so there are five. The Linux test shards (2.5 to 5 minutes) restore Vitest's compiled files, which took a third off a Studio shard on a Mac (65 s to 40 s, 85 s to 54 s), and the React Compiler's check over the whole client moved from a test that timed out at 60 s to `check:react-compiler` in Check (4.6 minutes before it). Next check: the Studio suite's seconds in each Linux shard's "Time each suite" step against 100 to 204 s that day, and whether Check now sets the run's time.

2026-12-24: pushes to main since 2026-12-16 take a median of 6.2 minutes (356 runs, p90 9.9) and pull requests 6.0 (53 runs), against 4.4 and 4.1. No shard stands out: Linux tests are 4.3 to 4.8 minutes, Windows 4.0 to 4.5, browser 3.3 to 4.3. The suites grew, Studio's on Linux by about half since November, and the workspace suite runs in most pushes because its package changes in most. The cache still hits when a package is unchanged. What is left is a choice between more Linux shards, trimming the slowest files, and a new baseline.

Main's long tail is queueing: its runs wait for the one before. Without the wait the newest 120 are 5.6 at the median and 6.8 at p90, so measure from the first job's start.
