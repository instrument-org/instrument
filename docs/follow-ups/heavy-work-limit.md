# Whether one limit on tests, type checks and builds speeds them up

**Status:** open · **Check after:** 2027-01-08, after a week of many sessions working at once · **Last checked:** never

## What we're waiting to learn

Test runs, type checks and landings each had a limit of their own and app builds had none, so they piled up. From 2026-12-26 to 12-30, seven or more ran at once in 16% of the minutes any did, builds overlapped for about 8 hours, and the load reached 275 on 18 cores. A run of one node or dom test file took 3 s at the median with nothing beside it and 11 s with seven or more. Now they share a place for every four cores, and app builds go one at a time (`scripts/build-turn.ts`, and check-slot.mjs in `@instrument-org/agent-hooks`). The question: do the jobs finish sooner than their waits cost?

## The signal

`~/.cache/check-slots/waits.log` gets a line per job: `<time> tests|types|builds took|gave-up <seconds waited>`.

- `gave-up` lines, against all lines of that name: a job that waited out its limit and ran on top of the others.
- Waits of a minute or more, by name.
- How long a run of one test file takes in agents' transcripts, against the 3 s and 11 s above.

## Where to look

The log above on the development Mac, and `uptime` during a busy stretch.

## What each answer means

- **Few long waits, and one-file runs near 3 s on busy days:** close it.
- **Builds wait minutes behind each other:** most are `studio-drive boot`. Find out how much of a boot is the build, and give the turn back sooner.
- **Many `gave-up` lines:** the limit is too low for the work, or one kind takes most places. Look at which name holds them before raising it.
- **Load still far above the core count:** the rest comes from what takes no place: runs of one test file, end-of-turn checks, landings, and builds in other repos.
