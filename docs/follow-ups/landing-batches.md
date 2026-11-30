# Whether batched landings save more than their failures cost

**Status:** open · **Check after:** 2026-12-14, after two weeks of many sessions landing at once · **Last checked:** never

## What we're waiting to learn

`scripts/land.sh` takes the landings waiting in its queue into the one whose turn it is and checks them as one change, so three branches finishing together pay for one round of checks instead of three. A batch that fails costs more than landing alone did: the combined round, then each branch's own. Batching pays only while batches rarely fail. Before it, a third of landings waited for the one ahead and one in seven waited two minutes or more.

## The signal

`.git/check-slots/log` in the primary checkout gets one line per round of landing checks: `<time> land-checks pass|fail <branches checked together>`. The `land took <seconds>` lines beside them are each landing's wait for its turn.

- `fail` lines with 2 or more branches, against all lines with 2 or more: how often a batch fails. Under one in five, batching pays.
- `fail` lines with 1 branch: how often a landing fails on its own, which is what a batch's chance of failing grows from.
- Waits in `land took` lines on busy days, against the 84-second average and 22-minute worst of 2026-11-27.
- No lines with 2 or more branches: landings never overlapped enough to batch, and the queue costs nothing either way.

## Where to look

The log above on the development Mac.

## What each answer means

- **Batches rarely fail and waits fell:** close it.
- **Batches fail often:** find out whether a few kinds of change cause most failures (types in a shared package, the startup budget) and keep those out of batches as the lockfile is kept out, or lower `LAND_BATCH_MAX`.
- **Waits still long with batches passing:** the checks per round are the cost; look at which step of `scripts/land-checks.sh` takes longest.

## Result
