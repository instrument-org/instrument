# Whether copy marks stop agents rewriting a person's words

**Status:** open · **Check after:** 2027-01-21, after four weeks with the check comparing words · **Last checked:** 2026-12-24

## What we're waiting to learn

A `copy: <person>` comment marks words a person chose (AGENTS.md › UI copy), and `scripts/copy-marks.ts` refuses a commit that changes a marked line without a `Copy-change: <person> asked` trailer. The marks started as a backfill of Neil's copy commits. What isn't known is whether agents add marks going forward, whether the check stops real rewrites, and whether the trailer gets written without anyone asking.

## The signal

- Refusals: how often the check fired, and whether each was a rewrite that should have been stopped.
- `git log --format='%h %s%n%(trailers:key=Copy-change)' | grep -B1 Copy-change`: each trailer traced to a message where the person named the line, or not.
- New marks: `git log -S'copy: ' --format='%h %an %s'` after the backfill, and whether each followed a person's exact words.
- Copy a person changed back after an agent rewrote it, with no mark on the line.

## Where to look

Git history from the backfill commit on, and chat transcripts for the refusals.

## What each answer means

- **Refusals caught real rewrites and trailers trace to asks:** keep it; consider marks for layouts a person iterated on.
- **Trailers written without an ask:** the trailer alone is too easy; require the person's name to match a teammate and review those commits.
- **No new marks after the backfill:** the rule isn't being followed when words come from a person; move the instruction where copy is written (the commit skill) or drop the experiment.
- **Rewrites back with no mark:** marks need a wider net than exact words.

## Result

2026-12-14 to 2026-12-24. Four of 1,805 commits carry `Copy-change`, and they are the only ones in which marked words changed; all four trace to a person's ask. 53 marks were added after the backfill.

The check refused five commits in this repository. In at least four the words had not changed: an agent had re-indented or moved the line, then reshaped its JSX to get past. The check compared line positions, and now compares the words. No refusal is shown to have stopped a rewrite of a person's words, which is what the next look is for.
